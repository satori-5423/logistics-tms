import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requirePermission } from "./http.ts";

const MessageInput = z.object({
  body: z.string().trim().min(1).max(1000),
});

interface MessageRow {
  id: string;
  waybill_no: string;
  sender_user_id: string;
  from_driver: boolean;
  body: string;
  created_at: Date | string;
  username: string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapMessage(row: MessageRow) {
  const senderUserId = String(row.sender_user_id);
  return {
    id: String(row.id),
    waybillNo: String(row.waybill_no),
    body: String(row.body),
    fromDriver: Boolean(row.from_driver),
    senderUserId,
    senderUsername: row.username == null ? senderUserId : String(row.username),
    createdAt: iso(row.created_at),
  };
}

const MESSAGE_SELECT = `
  select m.id, m.waybill_no, m.sender_user_id, m.from_driver, m.body, m.created_at,
         u.username
    from platform.dispatch_message m
    left join platform.app_user u
      on u.id = m.sender_user_id and u.tenant_id = m.tenant_id
`;

async function listMessages(db: Db, tenantId: string, waybillNo: string) {
  const { rows } = await db.query<MessageRow>(
    `${MESSAGE_SELECT}
      where m.tenant_id = $1 and m.waybill_no = $2
      order by m.created_at asc, m.id asc`,
    [tenantId, waybillNo],
  );
  return rows.map(mapMessage);
}

async function insertMessage(
  ctx: ModuleContext,
  input: {
    tenantId: string;
    waybillNo: string;
    senderUserId: string;
    fromDriver: boolean;
    body: string;
  },
) {
  const { rows } = await ctx.db.query<{ id: string }>(
    `insert into platform.dispatch_message
       (id, tenant_id, waybill_no, sender_user_id, from_driver, body)
     values (gen_random_uuid(), $1, $2, $3, $4, $5)
     returning id`,
    [input.tenantId, input.waybillNo, input.senderUserId, input.fromDriver, input.body],
  );
  const { rows: loaded } = await ctx.db.query<MessageRow>(
    `${MESSAGE_SELECT} where m.tenant_id = $1 and m.id = $2`,
    [input.tenantId, rows[0]!.id],
  );
  return mapMessage(loaded[0]!);
}

function driverWaybillNotFound(): AppError {
  return new AppError("NOT_FOUND", "waybill not found");
}

async function assertDriverAssigned(
  ctx: ModuleContext,
  tenantId: string,
  waybillNo: string,
  driverUserId: string,
): Promise<void> {
  if (!ctx.ports.transport.getDriverUserId) throw driverWaybillNotFound();
  const assigned = await ctx.ports.transport.getDriverUserId(tenantId, waybillNo);
  if (!assigned || assigned !== driverUserId) throw driverWaybillNotFound();
}

async function assertTenantWaybill(
  ctx: ModuleContext,
  tenantId: string,
  waybillNo: string,
): Promise<void> {
  const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, waybillNo);
  if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
}

/** Driver and dispatch message threads keyed by waybill number. */
export function registerDispatchMessageRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
): void {
  app.get(
    "/api/v1/driver/waybills/:waybillNo/messages",
    { preHandler: [requirePermission("driver:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertDriverAssigned(
        ctx,
        principal.tenantId,
        params.waybillNo,
        principal.userId,
      );
      return {
        items: await listMessages(ctx.db, principal.tenantId, params.waybillNo),
      };
    },
  );

  app.post(
    "/api/v1/driver/waybills/:waybillNo/messages",
    { preHandler: [requirePermission("driver:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertDriverAssigned(
        ctx,
        principal.tenantId,
        params.waybillNo,
        principal.userId,
      );
      const input = parseBody(MessageInput, request.body);
      const message = await insertMessage(ctx, {
        tenantId: principal.tenantId,
        waybillNo: params.waybillNo,
        senderUserId: principal.userId,
        fromDriver: true,
        body: input.body,
      });
      reply.code(201);
      return message;
    },
  );

  app.get(
    "/api/v1/waybills/:waybillNo/messages",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertTenantWaybill(ctx, principal.tenantId, params.waybillNo);
      return {
        items: await listMessages(ctx.db, principal.tenantId, params.waybillNo),
      };
    },
  );

  app.post(
    "/api/v1/waybills/:waybillNo/messages",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertTenantWaybill(ctx, principal.tenantId, params.waybillNo);
      const input = parseBody(MessageInput, request.body);
      const message = await insertMessage(ctx, {
        tenantId: principal.tenantId,
        waybillNo: params.waybillNo,
        senderUserId: principal.userId,
        fromDriver: false,
        body: input.body,
      });
      reply.code(201);
      return message;
    },
  );
}
