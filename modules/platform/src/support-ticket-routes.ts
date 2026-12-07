import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
} from "./http.ts";
import { withTransaction } from "./tx.ts";

const TICKET_STATUSES = ["OPEN", "RESOLVED", "CLOSED"] as const;
const TicketStatus = z.enum(TICKET_STATUSES);

const TicketParams = z.object({ id: z.string().uuid() });

const CreateTicketInput = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(4000),
});

const MessageInput = z.object({
  body: z.string().trim().min(1).max(4000),
});

const TicketStatusInput = z.object({
  status: TicketStatus,
});

const TicketListQuery = z.object({
  status: TicketStatus.optional(),
  customerId: z.string().uuid().optional(),
});

interface TicketRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  subject: string;
  status: string;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface MessageRow {
  id: string;
  ticket_id: string;
  sender_user_id: string;
  from_customer: boolean;
  body: string;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapTicketSummary(row: TicketRow) {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    subject: String(row.subject),
    status: String(row.status),
    createdBy: String(row.created_by),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapMessage(row: MessageRow) {
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    body: String(row.body),
    fromCustomer: Boolean(row.from_customer),
    senderUserId: String(row.sender_user_id),
    createdAt: iso(row.created_at),
  };
}

const TICKET_COLUMNS = `id, tenant_id, customer_id, subject, status, created_by, created_at, updated_at`;
const MESSAGE_COLUMNS = `id, ticket_id, sender_user_id, from_customer, body, created_at`;

async function loadTicketDetail(
  db: Db,
  tenantId: string,
  ticketId: string,
  customerId: string | null,
) {
  const { rows } = await db.query<TicketRow>(
    `select ${TICKET_COLUMNS}
       from platform.support_ticket
      where tenant_id = $1
        and id = $2
        and ($3::uuid is null or customer_id = $3)`,
    [tenantId, ticketId, customerId],
  );
  const ticket = rows[0];
  if (!ticket) return null;
  const { rows: messages } = await db.query<MessageRow>(
    `select ${MESSAGE_COLUMNS}
       from platform.support_ticket_message
      where tenant_id = $1 and ticket_id = $2
      order by created_at asc, id asc`,
    [tenantId, ticketId],
  );
  return {
    ...mapTicketSummary(ticket),
    messages: messages.map(mapMessage),
  };
}

async function insertMessage(
  db: Db,
  input: {
    tenantId: string;
    ticketId: string;
    senderUserId: string;
    fromCustomer: boolean;
    body: string;
  },
) {
  const { rows } = await db.query<MessageRow>(
    `insert into platform.support_ticket_message
       (id, tenant_id, ticket_id, sender_user_id, from_customer, body)
     values ($1, $2, $3, $4, $5, $6)
     returning ${MESSAGE_COLUMNS}`,
    [
      randomUUID(),
      input.tenantId,
      input.ticketId,
      input.senderUserId,
      input.fromCustomer,
      input.body,
    ],
  );
  await db.query(
    `update platform.support_ticket
        set updated_at = now()
      where tenant_id = $1 and id = $2`,
    [input.tenantId, input.ticketId],
  );
  return mapMessage(rows[0]!);
}

function parseTicketParams(params: unknown): { id: string } {
  const parsed = TicketParams.safeParse(params);
  if (!parsed.success) {
    throw new AppError("VALIDATION_FAILED", "invalid ticket id", parsed.error.issues);
  }
  return parsed.data;
}

/** Customer and support-agent ticket threads. */
export function registerSupportTicketRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
): void {
  app.post(
    "/api/v1/customer/support-tickets",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CreateTicketInput, request.body);
      const ticketId = randomUUID();

      const detail = await withTransaction(ctx.db, async (client) => {
        await client.query(
          `insert into platform.support_ticket
             (id, tenant_id, customer_id, subject, status, created_by)
           values ($1, $2, $3, $4, 'OPEN', $5)`,
          [ticketId, principal.tenantId, customerId, input.subject, principal.userId],
        );
        await client.query(
          `insert into platform.support_ticket_message
             (id, tenant_id, ticket_id, sender_user_id, from_customer, body)
           values ($1, $2, $3, $4, true, $5)`,
          [randomUUID(), principal.tenantId, ticketId, principal.userId, input.body],
        );
        return loadTicketDetail(client, principal.tenantId, ticketId, customerId);
      });
      if (!detail) throw new AppError("INTERNAL", "failed to create ticket");

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "support_ticket.create",
        entity: "support_ticket",
        entityId: ticketId,
        data: { customerId, subject: detail.subject, status: detail.status },
      });
      reply.code(201);
      return detail;
    },
  );

  app.get(
    "/api/v1/customer/support-tickets",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const { rows } = await ctx.db.query<TicketRow>(
        `select ${TICKET_COLUMNS}
           from platform.support_ticket
          where tenant_id = $1 and customer_id = $2
          order by updated_at desc, id desc`,
        [principal.tenantId, customerId],
      );
      return { items: rows.map(mapTicketSummary) };
    },
  );

  app.get(
    "/api/v1/customer/support-tickets/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const params = parseTicketParams(request.params);
      const detail = await loadTicketDetail(
        ctx.db,
        principal.tenantId,
        params.id,
        customerId,
      );
      if (!detail) throw new AppError("NOT_FOUND", "support ticket not found");
      return detail;
    },
  );

  app.post(
    "/api/v1/customer/support-tickets/:id/messages",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const params = parseTicketParams(request.params);
      const input = parseBody(MessageInput, request.body);

      const message = await withTransaction(ctx.db, async (client) => {
        const { rows } = await client.query<{ status: string }>(
          `select status
             from platform.support_ticket
            where tenant_id = $1 and id = $2 and customer_id = $3
            for update`,
          [principal.tenantId, params.id, customerId],
        );
        const ticket = rows[0];
        if (!ticket) throw new AppError("NOT_FOUND", "support ticket not found");
        if (ticket.status === "CLOSED") {
          throw new AppError("CONFLICT", "support ticket is closed");
        }
        return insertMessage(client, {
          tenantId: principal.tenantId,
          ticketId: params.id,
          senderUserId: principal.userId,
          fromCustomer: true,
          body: input.body,
        });
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "support_ticket.reply",
        entity: "support_ticket",
        entityId: params.id,
        data: { customerId, fromCustomer: true },
      });
      reply.code(201);
      return message;
    },
  );

  app.get(
    "/api/v1/platform/support-tickets",
    { preHandler: [requirePermission("support:read")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(TicketListQuery, request.query);
      const { rows } = await ctx.db.query<TicketRow>(
        `select ${TICKET_COLUMNS}
           from platform.support_ticket
          where tenant_id = $1
            and ($2::text is null or status = $2)
            and ($3::uuid is null or customer_id = $3)
          order by updated_at desc, id desc
          limit 200`,
        [principal.tenantId, query.status ?? null, query.customerId ?? null],
      );
      return { items: rows.map(mapTicketSummary) };
    },
  );

  app.get(
    "/api/v1/platform/support-tickets/:id",
    { preHandler: [requirePermission("support:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = parseTicketParams(request.params);
      const detail = await loadTicketDetail(ctx.db, principal.tenantId, params.id, null);
      if (!detail) throw new AppError("NOT_FOUND", "support ticket not found");
      return detail;
    },
  );

  app.post(
    "/api/v1/platform/support-tickets/:id/messages",
    { preHandler: [requirePermission("support:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = parseTicketParams(request.params);
      const input = parseBody(MessageInput, request.body);

      const result = await withTransaction(ctx.db, async (client) => {
        const { rows } = await client.query<{ status: string; customer_id: string }>(
          `select status, customer_id
             from platform.support_ticket
            where tenant_id = $1 and id = $2
            for update`,
          [principal.tenantId, params.id],
        );
        const ticket = rows[0];
        if (!ticket) throw new AppError("NOT_FOUND", "support ticket not found");
        if (ticket.status === "CLOSED") {
          throw new AppError("CONFLICT", "support ticket is closed");
        }
        const message = await insertMessage(client, {
          tenantId: principal.tenantId,
          ticketId: params.id,
          senderUserId: principal.userId,
          fromCustomer: false,
          body: input.body,
        });
        return { message, customerId: String(ticket.customer_id) };
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "support_ticket.reply",
        entity: "support_ticket",
        entityId: params.id,
        data: { customerId: result.customerId, fromCustomer: false },
      });
      reply.code(201);
      return result.message;
    },
  );

  app.patch(
    "/api/v1/platform/support-tickets/:id",
    { preHandler: [requirePermission("support:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = parseTicketParams(request.params);
      const input = parseBody(TicketStatusInput, request.body);
      const { rows } = await ctx.db.query<TicketRow>(
        `update platform.support_ticket
            set status = $3, updated_at = now()
          where tenant_id = $1 and id = $2
          returning ${TICKET_COLUMNS}`,
        [principal.tenantId, params.id, input.status],
      );
      const ticket = rows[0];
      if (!ticket) throw new AppError("NOT_FOUND", "support ticket not found");

      const summary = mapTicketSummary(ticket);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "support_ticket.status",
        entity: "support_ticket",
        entityId: summary.id,
        data: { customerId: summary.customerId, status: summary.status },
      });
      return summary;
    },
  );
}
