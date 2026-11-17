import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { EVENT_NAMES, type ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requirePermission } from "./http.ts";
import {
  WEBHOOK_BACKFILL_LIMIT,
  WEBHOOK_BATCH_SIZE,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMEOUT_MS,
  parseWebhookUrl,
  webhookBackoffSeconds,
  webhookSignature,
} from "./webhook.ts";
import {
  assertPublicWebhookTarget,
  systemWebhookResolver,
  type WebhookResolver,
} from "./webhook-target.ts";
import { createWebhookTransport, type WebhookTransport } from "./webhook-transport.ts";

const WebhookParams = z.object({ id: z.string().uuid() });

const EventList = z
  .array(z.enum(EVENT_NAMES))
  .min(1)
  .max(100)
  .transform((values) => [...new Set(values)]);

const WebhookInput = z.object({
  url: z.string().trim().min(1).max(2000),
  events: EventList,
  secret: z.string().min(16).max(200).optional(),
  active: z.boolean().optional(),
});

const WebhookUpdate = z
  .object({
    url: z.string().trim().min(1).max(2000).optional(),
    events: EventList.optional(),
    secret: z.string().min(16).max(200).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");

interface SubscriptionRow {
  id: string;
  tenant_id: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  created_at: Date | string;
}

interface DeliveryRow {
  id: string;
  event_id: string;
  event_name: string;
  payload: unknown;
  status: string;
  attempts: number;
  next_attempt_at: Date | string;
  last_error: string | null;
  created_at: Date | string;
  delivered_at: Date | string | null;
}

interface ClaimedDeliveryRow {
  id: string;
  subscription_id: string;
  event_id: string;
  event_name: string;
  attempts: number;
  payload: unknown;
}

interface SubscriptionSecretRow {
  id: string;
  url: string;
  secret: string;
}

interface EventMetaRow {
  id: string;
  version: number;
  occurred_at: Date | string;
  correlation_id: string | null;
}

export interface WebhookDispatchReport {
  tenantId: string;
  created: number;
  attempted: number;
  delivered: number;
  failed: number;
  exhausted: number;
}

export interface WebhookDispatchOptions {
  resolve?: WebhookResolver;
  transport?: WebhookTransport;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapSubscription(row: SubscriptionRow) {
  return {
    id: String(row.id),
    url: String(row.url),
    events: row.events ?? [],
    active: Boolean(row.active),
    createdAt: iso(row.created_at),
  };
}

function mapDelivery(row: DeliveryRow) {
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    eventName: String(row.event_name),
    payload: row.payload,
    status: String(row.status),
    attempts: Number(row.attempts),
    nextAttemptAt: iso(row.next_attempt_at),
    lastError: row.last_error == null ? null : String(row.last_error),
    createdAt: iso(row.created_at),
    deliveredAt: row.delivered_at == null ? null : iso(row.delivered_at),
  };
}

function normalizeWebhookUrl(raw: string): string {
  const url = parseWebhookUrl(raw);
  if (!url) throw new AppError("VALIDATION_FAILED", "webhook url must be an absolute http or https URL");
  return url;
}

function parseParams(params: unknown): { id: string } {
  const parsed = WebhookParams.safeParse(params);
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "invalid webhook id", parsed.error.issues);
  return parsed.data;
}

/**
 * Create delivery rows for events produced since each active subscription was
 * created and not yet queued for it. The unique key keeps concurrent
 * schedulers from enqueuing the same event twice.
 */
async function createPendingDeliveries(ctx: ModuleContext, tenantId: string): Promise<number> {
  const { rowCount } = await ctx.db.query(
    `insert into platform.webhook_delivery
       (id, subscription_id, event_id, event_name, payload)
     select gen_random_uuid(), s.id, o.id, o.name, o.payload
       from platform.webhook_subscription s
       join platform.outbox o
         on o.tenant_id = s.tenant_id
        and o.occurred_at >= s.created_at
        and (cardinality(s.events) = 0 or o.name = any(s.events))
      where s.tenant_id = $1
        and s.active
        and not exists (
          select 1 from platform.webhook_delivery d
           where d.subscription_id = s.id and d.event_id = o.id
        )
      order by o.occurred_at asc
      limit $2
     on conflict (subscription_id, event_id) do nothing`,
    [tenantId, WEBHOOK_BACKFILL_LIMIT],
  );
  return rowCount ?? 0;
}

/**
 * Claim due deliveries by incrementing their attempt counter. Rows are locked
 * with `skip locked` so two scheduler instances do not send the same attempt.
 * The five minute lease is overwritten with the real backoff on failure.
 */
async function claimDueDeliveries(
  ctx: ModuleContext,
  tenantId: string,
): Promise<ClaimedDeliveryRow[]> {
  const { rows } = await ctx.db.query<ClaimedDeliveryRow>(
    `update platform.webhook_delivery d
        set attempts = d.attempts + 1,
            last_error = null,
            next_attempt_at = now() + interval '5 minutes'
       from (
         select d2.id
           from platform.webhook_delivery d2
           join platform.webhook_subscription s2 on s2.id = d2.subscription_id
          where s2.tenant_id = $1
            and s2.active
            and d2.status = 'pending'
            and d2.next_attempt_at <= now()
          order by d2.next_attempt_at asc, d2.id asc
          limit $2
          for update of d2 skip locked
       ) due
      where d.id = due.id
     returning d.id, d.subscription_id, d.event_id, d.event_name, d.attempts, d.payload`,
    [tenantId, WEBHOOK_BATCH_SIZE],
  );
  return rows;
}

async function recordDeliveryFailure(
  ctx: ModuleContext,
  deliveryId: string,
  attempts: number,
  message: string,
  report: WebhookDispatchReport,
): Promise<void> {
  const isExhausted = attempts >= WEBHOOK_MAX_ATTEMPTS;
  const error = message.slice(0, 2000);
  await ctx.db.query(
    `update platform.webhook_delivery
        set status = $2,
            last_error = $3,
            next_attempt_at = now() + make_interval(secs => $4)
      where id = $1`,
    [deliveryId, isExhausted ? "failed" : "pending", error, webhookBackoffSeconds(attempts)],
  );
  report.failed += 1;
  if (isExhausted) report.exhausted += 1;
}

/**
 * Dispatch due deliveries for one tenant. A scheduler outside the worker calls
 * this endpoint; deliveries are attempted in small batches and failures are
 * rescheduled with exponential backoff until `WEBHOOK_MAX_ATTEMPTS`.
 */
export async function dispatchDueWebhooks(
  ctx: ModuleContext,
  tenantId: string,
  options: WebhookDispatchOptions = {},
): Promise<WebhookDispatchReport> {
  const resolve = options.resolve ?? systemWebhookResolver;
  const transport = options.transport ?? createWebhookTransport({ resolve });
  const created = await createPendingDeliveries(ctx, tenantId);
  const claimed = await claimDueDeliveries(ctx, tenantId);
  const report: WebhookDispatchReport = {
    tenantId,
    created,
    attempted: claimed.length,
    delivered: 0,
    failed: 0,
    exhausted: 0,
  };
  if (claimed.length === 0) return report;

  const subscriptionIds = [...new Set(claimed.map((row) => String(row.subscription_id)))];
  const eventIds = [...new Set(claimed.map((row) => String(row.event_id)))];
  const [subscriptions, events] = await Promise.all([
    ctx.db.query<SubscriptionSecretRow>(
      `select id, url, secret from platform.webhook_subscription where id = any($1::uuid[])`,
      [subscriptionIds],
    ),
    ctx.db.query<EventMetaRow>(
      `select id, version, occurred_at, correlation_id
         from platform.outbox
        where id = any($1::uuid[])`,
      [eventIds],
    ),
  ]);
  const subscriptionById = new Map(subscriptions.rows.map((row) => [String(row.id), row]));
  const eventById = new Map(events.rows.map((row) => [String(row.id), row]));

  for (const delivery of claimed) {
    const subscription = subscriptionById.get(String(delivery.subscription_id));
    const event = eventById.get(String(delivery.event_id));
    if (!subscription || !event) {
      await recordDeliveryFailure(
        ctx,
        delivery.id,
        delivery.attempts,
        "webhook subscription or event missing",
        report,
      );
      continue;
    }

    const body = JSON.stringify({
      id: String(delivery.event_id),
      name: String(delivery.event_name),
      version: Number(event.version),
      tenantId,
      occurredAt: iso(event.occurred_at),
      ...(event.correlation_id ? { correlationId: String(event.correlation_id) } : {}),
      payload: delivery.payload,
    });

    let url: URL | null = null;
    try {
      url = new URL(String(subscription.url));
    } catch {
      url = null;
    }
    if (!url) {
      await recordDeliveryFailure(
        ctx,
        delivery.id,
        delivery.attempts,
        "invalid webhook url",
        report,
      );
      continue;
    }
    try {
      await assertPublicWebhookTarget(url, resolve);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordDeliveryFailure(ctx, delivery.id, delivery.attempts, message, report);
      continue;
    }

    const result = await transport({
      url,
      body,
      headers: {
        "content-type": "application/json",
        "user-agent": "logistics-tms-webhook/1.0",
        [WEBHOOK_SIGNATURE_HEADER]: webhookSignature(String(subscription.secret), body),
        [WEBHOOK_EVENT_HEADER]: String(delivery.event_name),
      },
      timeoutMs: WEBHOOK_TIMEOUT_MS,
    });

    if (result.ok) {
      await ctx.db.query(
        `update platform.webhook_delivery
            set status = 'delivered', delivered_at = now(), last_error = null
          where id = $1`,
        [delivery.id],
      );
      report.delivered += 1;
      continue;
    }

    await recordDeliveryFailure(
      ctx,
      delivery.id,
      delivery.attempts,
      result.error ?? "delivery failed",
      report,
    );
  }

  return report;
}

/** Tenant webhook subscriptions, delivery log and external dispatch endpoint. */
export function registerWebhookRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
  options: WebhookDispatchOptions = {},
): void {
  app.get(
    "/api/v1/platform/webhooks",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<SubscriptionRow>(
        `select id, tenant_id, url, secret, events, active, created_at
           from platform.webhook_subscription
          where tenant_id = $1
          order by created_at asc, id asc`,
        [principal.tenantId],
      );
      return { items: rows.map(mapSubscription) };
    },
  );

  app.post(
    "/api/v1/platform/webhooks",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const input = parseBody(WebhookInput, request.body);
      const url = normalizeWebhookUrl(input.url);
      const secret = input.secret ?? randomBytes(32).toString("hex");
      const { rows } = await ctx.db.query<SubscriptionRow>(
        `insert into platform.webhook_subscription
           (id, tenant_id, url, secret, events, active)
         values ($1, $2, $3, $4, $5::text[], $6)
         returning id, tenant_id, url, secret, events, active, created_at`,
        [
          randomUUID(),
          principal.tenantId,
          url,
          secret,
          input.events,
          input.active ?? true,
        ],
      );
      const row = rows[0]!;
      const subscription = mapSubscription(row);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "webhook.create",
        entity: "webhook_subscription",
        entityId: subscription.id,
        data: { url: subscription.url, events: subscription.events, active: subscription.active },
      });
      reply.code(201);
      return { ...subscription, secret };
    },
  );

  app.post(
    "/api/v1/platform/webhooks/dispatch-due",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      return dispatchDueWebhooks(ctx, principal.tenantId, options);
    },
  );

  app.patch(
    "/api/v1/platform/webhooks/:id",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = parseParams(request.params);
      const input = parseBody(WebhookUpdate, request.body);
      const url = input.url === undefined ? null : normalizeWebhookUrl(input.url);
      const { rows } = await ctx.db.query<SubscriptionRow>(
        `update platform.webhook_subscription
            set url = coalesce($3, url),
                events = coalesce($4::text[], events),
                secret = coalesce($5, secret),
                active = coalesce($6, active)
          where tenant_id = $1 and id = $2
          returning id, tenant_id, url, secret, events, active, created_at`,
        [
          principal.tenantId,
          params.id,
          url,
          input.events ?? null,
          input.secret ?? null,
          input.active ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new AppError("NOT_FOUND", "webhook subscription not found");
      const subscription = mapSubscription(row);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "webhook.update",
        entity: "webhook_subscription",
        entityId: subscription.id,
        data: { fields: Object.keys(input) },
      });
      return subscription;
    },
  );

  app.delete(
    "/api/v1/platform/webhooks/:id",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = parseParams(request.params);
      const { rowCount } = await ctx.db.query(
        `delete from platform.webhook_subscription
          where tenant_id = $1 and id = $2
          returning id`,
        [principal.tenantId, params.id],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "webhook subscription not found");
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "webhook.delete",
        entity: "webhook_subscription",
        entityId: params.id,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/platform/webhooks/:id/deliveries",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = parseParams(request.params);
      const { rowCount } = await ctx.db.query(
        `select 1 from platform.webhook_subscription where tenant_id = $1 and id = $2`,
        [principal.tenantId, params.id],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "webhook subscription not found");

      const { rows } = await ctx.db.query<DeliveryRow>(
        `select id, event_id, event_name, payload, status, attempts,
                next_attempt_at, last_error, created_at, delivered_at
           from platform.webhook_delivery
          where subscription_id = $1
          order by created_at desc, id desc
          limit 100`,
        [params.id],
      );
      return { items: rows.map(mapDelivery) };
    },
  );
}
