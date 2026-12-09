import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { CreateOrderInput, ModuleContext, Order, Principal } from "@logistics/contracts";
import {
  AppError,
  CreateOrderInputSchema,
  DateOnlySchema,
  EventPayloads,
  formatReference,
} from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  withTransaction,
} from "@logistics/module-platform";
import { recordOrderRevision } from "../revisions.ts";
import {
  LineRow,
  ListOrdersQuery,
  OrderRow,
  RouteRuntime,
  SourceOrdersBody,
  createOrder,
  customerIdsMatching,
  dateOnly,
  loadOrderById,
  parseIdParam,
  prepareOrder,
  sourceWarehousesForCustomer,
} from "./shared.ts";

const CustomerCreateOrderBody = CreateOrderInputSchema.omit({ customerId: true });
const CustomerDraftBody = CreateOrderInputSchema.omit({ customerId: true });
const CustomerDraftUpdateBody = CustomerDraftBody.partial().extend({
  requestedDate: DateOnlySchema.nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
});

type CustomerDraftInput = z.infer<typeof CustomerDraftBody>;
type CustomerDraftUpdateInput = z.infer<typeof CustomerDraftUpdateBody>;

function requireCustomerPrincipal(request: FastifyRequest): { principal: Principal; customerId: string } {
  const principal = principalOf(request);
  if (!principal.roles.includes("customer")) {
    throw new AppError("FORBIDDEN", "customer role required");
  }
  if (!principal.customerId) {
    throw new AppError("FORBIDDEN", "customer account is not bound to a customer record yet");
  }
  return { principal, customerId: principal.customerId };
}

interface CreditHold {
  limit: number;
  outstanding: number;
  currency: string;
}

type CreditDecision =
  | { kind: "created" }
  | { kind: "approval" }
  | { kind: "exceeded"; hold: CreditHold };

async function creditDecisionFor(
  ctx: ModuleContext,
  tenantId: string,
  customerId: string,
): Promise<CreditDecision> {
  const getCredit = ctx.ports.mdm.getCustomerCredit;
  if (!getCredit) return { kind: "approval" };
  const credit = await getCredit(tenantId, customerId);
  if (!credit || credit.limit <= 0) return { kind: "approval" };

  const getOutstanding = ctx.ports.billing?.customerOutstanding;
  if (!getOutstanding) return { kind: "approval" };
  const outstanding = await getOutstanding(tenantId, customerId);
  if (outstanding.length === 0) return { kind: "created" };

  const sameCurrency = outstanding.filter((row) => row.currency === credit.currency);
  if (sameCurrency.length === 0) return { kind: "approval" };

  const amount = sameCurrency.reduce((total, row) => total + row.amount, 0);
  if (amount >= credit.limit) {
    return {
      kind: "exceeded",
      hold: { limit: credit.limit, outstanding: amount, currency: credit.currency },
    };
  }
  return { kind: "created" };
}

async function createCustomerDraft(
  ctx: ModuleContext,
  tenantId: string,
  customerId: string,
  body: CustomerDraftInput,
): Promise<Order> {
  const input: CreateOrderInput = {
    customerId,
    warehouseId: body.warehouseId,
    ...(body.requestedDate ? { requestedDate: body.requestedDate } : {}),
    ...(body.remark ? { remark: body.remark } : {}),
    lines: body.lines,
  };
  const prepared = await prepareOrder(ctx, tenantId, input);
  const orderId = randomUUID();
  const reference = formatReference(
    "ORD",
    new Date().getUTCFullYear(),
    await ctx.ports.reference.next(tenantId, "order"),
  );

  await withTransaction(ctx.db, async (client) => {
    await client.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date, remark)
       values ($1, $2, $3, $4, $5, 'DRAFT', $6, $7)`,
      [
        orderId,
        tenantId,
        reference,
        customerId,
        input.warehouseId,
        input.requestedDate ?? null,
        input.remark ?? null,
      ],
    );
    for (const [index, line] of input.lines.entries()) {
      const item = prepared.items[index]!;
      await client.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity, batch, expiry_date)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), orderId, line.itemId, item.name, line.quantity, line.batch ?? null, line.expiryDate ?? null],
      );
    }
  });

  const order = await loadOrderById(ctx, tenantId, orderId);
  if (!order) throw new AppError("INTERNAL", "draft order could not be loaded");
  return order;
}

async function updateCustomerDraft(
  ctx: ModuleContext,
  tenantId: string,
  customerId: string,
  orderId: string,
  body: CustomerDraftUpdateInput,
): Promise<Order> {
  await withTransaction(ctx.db, async (client) => {
    const { rows: orderRows } = await client.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and customer_id = $3
        for update`,
      [tenantId, orderId, customerId],
    );
    const current = orderRows[0];
    if (!current) throw new AppError("NOT_FOUND", "order not found");
    if (current.status !== "DRAFT") {
      throw new AppError("CONFLICT", `cannot edit order in status ${current.status}`);
    }

    let lines = body.lines;
    if (!lines) {
      const { rows: lineRows } = await client.query<LineRow>(
        `select * from orders.sales_order_line where order_id = $1 order by item_name asc`,
        [orderId],
      );
      lines = lineRows.map((line) => ({
        itemId: line.item_id,
        quantity: line.quantity,
        ...(line.batch ? { batch: line.batch } : {}),
        ...(line.expiry_date ? { expiryDate: dateOnly(line.expiry_date) ?? undefined } : {}),
      }));
    }

    const requestedDate = body.requestedDate === undefined ? dateOnly(current.requested_date) : body.requestedDate;
    const remark = body.remark === undefined ? current.remark : body.remark;
    const candidate: Record<string, unknown> = {
      customerId,
      warehouseId: body.warehouseId ?? current.warehouse_id,
      lines,
    };
    if (requestedDate !== undefined && requestedDate !== null) candidate["requestedDate"] = requestedDate;
    if (remark !== undefined && remark !== null) candidate["remark"] = remark;

    const parsed = CreateOrderInputSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new AppError("VALIDATION_FAILED", "invalid draft order", parsed.error.issues);
    }
    const prepared = await prepareOrder(ctx, tenantId, parsed.data);

    await client.query(
      `update orders.sales_order
          set warehouse_id = $3, requested_date = $4, remark = $5, updated_at = now()
        where tenant_id = $1 and id = $2`,
      [tenantId, orderId, parsed.data.warehouseId, parsed.data.requestedDate ?? null, parsed.data.remark ?? null],
    );
    await client.query(`delete from orders.sales_order_line where order_id = $1`, [orderId]);
    for (const [index, line] of parsed.data.lines.entries()) {
      const item = prepared.items[index]!;
      await client.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity, batch, expiry_date)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), orderId, line.itemId, item.name, line.quantity, line.batch ?? null, line.expiryDate ?? null],
      );
    }
  });

  const order = await loadOrderById(ctx, tenantId, orderId);
  if (!order) throw new AppError("INTERNAL", "draft order could not be loaded");
  return order;
}

export function registerCustomerOrderRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db, hydrate } = runtime;

  app.post("/api/v1/customer/orders", { preHandler: [requireAuth()] }, async (request, reply) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const body = parseBody(CustomerCreateOrderBody, request.body);
    const order = await createOrder(ctx, principal.tenantId, { ...body, customerId });
    reply.code(201);
    return order;
  });

  app.get("/api/v1/customer/orders", { preHandler: [requireAuth()] }, async (request) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const query = parseQuery(ListOrdersQuery, request.query);
    const status = query.status ?? "";
    const search = query.q ?? "";
    const hasSearch = search.length > 0;
    const like = `%${search}%`;
    const searchCustomerIds = hasSearch ? await customerIdsMatching(ctx, principal.tenantId, search) : [];
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1
          and customer_id = $2
          and ($3 = '' or status = $3)
          and (not $4::boolean or reference ilike $5 or customer_id = any($6::uuid[]))
        order by created_at desc
        limit $7 offset $8`,
      [principal.tenantId, customerId, status, hasSearch, like, searchCustomerIds, pageSize, (page - 1) * pageSize],
    );
    const { rows: countRows } = await db.query(
      `select count(*)::int as total from orders.sales_order
        where tenant_id = $1
          and customer_id = $2
          and ($3 = '' or status = $3)
          and (not $4::boolean or reference ilike $5 or customer_id = any($6::uuid[]))`,
      [principal.tenantId, customerId, status, hasSearch, like, searchCustomerIds],
    );
    const items = await hydrate(rows, principal.tenantId);
    return { items, page, pageSize, total: Number(countRows[0]?.["total"] ?? 0) };
  });

  app.get("/api/v1/customer/orders/:id", { preHandler: [requireAuth()] }, async (request) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const params = request.params as { id: string };
    const orderId = parseIdParam(params.id, "order not found");
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and customer_id = $3`,
      [principal.tenantId, orderId, customerId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "order not found");
    const [order] = await hydrate([row], principal.tenantId);
    return order;
  });

  app.post("/api/v1/customer/orders/source", { preHandler: [requireAuth()] }, async (request) => {
    const { principal } = requireCustomerPrincipal(request);
    const body = parseBody(SourceOrdersBody, request.body);
    return sourceWarehousesForCustomer(ctx, principal.tenantId, body.lines);
  });

  app.post("/api/v1/customer/orders/drafts", { preHandler: [requireAuth()] }, async (request, reply) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const body = parseBody(CustomerDraftBody, request.body);
    const order = await createCustomerDraft(ctx, principal.tenantId, customerId, body);
    reply.code(201);
    return order;
  });

  app.patch("/api/v1/customer/orders/:id/draft", { preHandler: [requireAuth()] }, async (request) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const params = request.params as { id: string };
    const orderId = parseIdParam(params.id, "order not found");
    const body = parseBody(CustomerDraftUpdateBody, request.body);
    return updateCustomerDraft(ctx, principal.tenantId, customerId, orderId, body);
  });

  app.post("/api/v1/customer/orders/:id/submit", { preHandler: [requireAuth()] }, async (request) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const params = request.params as { id: string };
    const orderId = parseIdParam(params.id, "order not found");
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and customer_id = $3`,
      [principal.tenantId, orderId, customerId],
    );
    const order = rows[0];
    if (!order) throw new AppError("NOT_FOUND", "order not found");
    if (order.status === "PENDING_APPROVAL") {
      throw new AppError("CONFLICT", "order is already pending approval");
    }
    if (order.status !== "DRAFT") {
      throw new AppError("CONFLICT", `cannot submit order in status ${order.status}`);
    }

    const creditDecision = await creditDecisionFor(ctx, principal.tenantId, order.customer_id);
    if (creditDecision.kind !== "created") {
      const updated = await db.query<OrderRow>(
        `update orders.sales_order
            set status = 'PENDING_APPROVAL', approval_note = null, updated_at = now()
          where tenant_id = $1 and id = $2 and customer_id = $3 and status = 'DRAFT'
          returning *`,
        [principal.tenantId, order.id, customerId],
      );
      if (updated.rowCount === 0) throw new AppError("CONFLICT", "order was modified concurrently");
      if (creditDecision.kind === "exceeded") {
        await ctx.ports.audit.record({
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          action: "order.submit",
          entity: "order",
          entityId: order.id,
          data: {
            reason: "credit_limit_exceeded",
            limit: creditDecision.hold.limit,
            outstanding: creditDecision.hold.outstanding,
            currency: creditDecision.hold.currency,
          },
        });
      }
      const [hydrated] = await hydrate([updated.rows[0]!], principal.tenantId);
      return hydrated;
    }

    const updated = await db.query<OrderRow>(
      `update orders.sales_order
          set status = 'CREATED', approval_note = null, updated_at = now()
        where tenant_id = $1 and id = $2 and customer_id = $3 and status = 'DRAFT'
        returning *`,
      [principal.tenantId, order.id, customerId],
    );
    if (updated.rowCount === 0) throw new AppError("CONFLICT", "order was modified concurrently");

    const { rows: countRows } = await db.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order_line where order_id = $1`,
      [order.id],
    );
    await ctx.events.publish(db, {
      name: "order.created",
      tenantId: principal.tenantId,
      payload: EventPayloads["order.created"].parse({
        orderId: order.id,
        reference: order.reference,
        customerId: order.customer_id,
        warehouseId: order.warehouse_id,
        lineCount: Number(countRows[0]?.total ?? 0),
      }),
    });
    await recordOrderRevision(ctx, principal.tenantId, order.id, principal.userId);
    const [hydrated] = await hydrate([updated.rows[0]!], principal.tenantId);
    return hydrated;
  });
}
