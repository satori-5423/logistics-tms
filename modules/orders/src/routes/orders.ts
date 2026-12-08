import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Order } from "@logistics/contracts";
import { AppError, CreateOrderInputSchema, EventPayloads } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requirePermission,
} from "@logistics/module-platform";
import { recordOrderRevision } from "../revisions.ts";
import {
  ListOrdersQuery,
  OrderRow,
  RouteRuntime,
  SourceOrdersBody,
  allocateCreatedOrder,
  createOrder,
  createOrderIdempotent,
  customerIdsMatching,
  customerScope,
  parseIdParam,
  sourceWarehouses,
} from "./shared.ts";

const RejectOrderBody = z.object({
  reason: z.string().max(500).optional(),
});

const UpdateOrderPriorityBody = z.object({
  priority: z.number().int().min(0).max(100),
});

const AllocateBatchBody = z.object({
  limit: z.number().int().positive().max(500).optional(),
});

const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

function idempotencyKeyOf(request: FastifyRequest): string | null {
  const raw = request.headers[IDEMPOTENCY_KEY_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return null;
  if (value.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new AppError(
      "VALIDATION_FAILED",
      `Idempotency-Key must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    );
  }
  return value;
}

export function registerCoreOrderRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db, hydrate } = runtime;

  app.post(
    "/api/v1/orders",
    { preHandler: [requirePermission("orders:write")] },
    async (request, reply) => {
      const tenantId = principalOf(request).tenantId;
      const idempotencyKey = idempotencyKeyOf(request);
      const input = parseBody(CreateOrderInputSchema, request.body);
      const order = idempotencyKey
        ? await createOrderIdempotent(ctx, tenantId, input, idempotencyKey)
        : await createOrder(ctx, tenantId, input);
      reply.code(201);
      return order;
    },
  );

  app.get("/api/v1/orders", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const query = parseQuery(ListOrdersQuery, request.query);
    const status = query.status ?? "";
    const search = query.q ?? "";
    const hasSearch = search.length > 0;
    const like = `%${search}%`;
    const searchCustomerIds = hasSearch ? await customerIdsMatching(ctx, principal.tenantId, search) : [];
    const customerFilter = query.customerId ?? null;
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1
          and ($2 = '' or status = $2)
          and ($3::uuid is null or customer_id = $3)
          and (not $4::boolean or reference ilike $5 or customer_id = any($6::uuid[]))
          and ($7::uuid is null or customer_id = $7)
        order by created_at desc
        limit $8 offset $9`,
      [
        principal.tenantId,
        status,
        scope,
        hasSearch,
        like,
        searchCustomerIds,
        customerFilter,
        query.pageSize ?? 20,
        ((query.page ?? 1) - 1) * (query.pageSize ?? 20),
      ],
    );
    const { rows: countRows } = await db.query(
      `select count(*)::int as total from orders.sales_order
        where tenant_id = $1
          and ($2 = '' or status = $2)
          and ($3::uuid is null or customer_id = $3)
          and (not $4::boolean or reference ilike $5 or customer_id = any($6::uuid[]))
          and ($7::uuid is null or customer_id = $7)`,
      [principal.tenantId, status, scope, hasSearch, like, searchCustomerIds, customerFilter],
    );
    const items = await hydrate(rows, principal.tenantId);
    return { items, page: query.page ?? 1, pageSize: query.pageSize ?? 20, total: Number(countRows[0]?.["total"] ?? 0) };
  });

  app.get("/api/v1/orders/:id", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const params = request.params as { id: string };
    const orderId = parseIdParam(params.id, "order not found");
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and ($3::uuid is null or customer_id = $3)`,
      [principal.tenantId, orderId, scope],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "order not found");
    const [order] = await hydrate([row], principal.tenantId);
    return order;
  });

  app.post("/api/v1/orders/source", { preHandler: [requirePermission("orders:read")] }, async (request) => {
    const tenantId = principalOf(request).tenantId;
    const body = parseBody(SourceOrdersBody, request.body);
    return sourceWarehouses(ctx, tenantId, body.lines);
  });

  app.post(
    "/api/v1/orders/:id/approve",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const orderId = parseIdParam(params.id, "order not found");
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, orderId],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status !== "PENDING_APPROVAL") {
        throw new AppError("CONFLICT", `cannot approve order in status ${order.status}`);
      }

      const updated = await db.query<OrderRow>(
        `update orders.sales_order
            set status = 'CREATED', approval_note = null, updated_at = now()
          where tenant_id = $1 and id = $2 and status = 'PENDING_APPROVAL'
          returning *`,
        [tenantId, order.id],
      );
      if (updated.rowCount === 0) throw new AppError("CONFLICT", "order was modified concurrently");

      const { rows: countRows } = await db.query<{ total: number }>(
        `select count(*)::int as total from orders.sales_order_line where order_id = $1`,
        [order.id],
      );
      await ctx.events.publish(db, {
        name: "order.created",
        tenantId,
        payload: EventPayloads["order.created"].parse({
          orderId: order.id,
          reference: order.reference,
          customerId: order.customer_id,
          warehouseId: order.warehouse_id,
          lineCount: Number(countRows[0]?.total ?? 0),
        }),
      });
      await recordOrderRevision(ctx, tenantId, order.id, principal.userId);
      const [hydrated] = await hydrate([updated.rows[0]!], tenantId);
      return hydrated;
    },
  );

  app.post(
    "/api/v1/orders/:id/reject",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const tenantId = principalOf(request).tenantId;
      const params = request.params as { id: string };
      const orderId = parseIdParam(params.id, "order not found");
      const body = parseBody(RejectOrderBody, request.body ?? {});
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, orderId],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status !== "PENDING_APPROVAL") {
        throw new AppError("CONFLICT", `cannot reject order in status ${order.status}`);
      }

      const updated = await db.query<OrderRow>(
        `update orders.sales_order
            set status = 'DRAFT', approval_note = $3, updated_at = now()
          where tenant_id = $1 and id = $2 and status = 'PENDING_APPROVAL'
          returning *`,
        [tenantId, order.id, body.reason ?? null],
      );
      if (updated.rowCount === 0) throw new AppError("CONFLICT", "order was modified concurrently");
      const [hydrated] = await hydrate([updated.rows[0]!], tenantId);
      return hydrated;
    },
  );

  app.patch(
    "/api/v1/orders/:id/priority",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const orderId = parseIdParam(params.id, "order not found");
      const body = parseBody(UpdateOrderPriorityBody, request.body);
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, orderId],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status !== "CREATED") {
        throw new AppError("CONFLICT", `cannot update priority for order in status ${order.status}`);
      }
      const updated = await db.query<OrderRow>(
        `update orders.sales_order
            set priority = $3, updated_at = now()
          where tenant_id = $1 and id = $2 and status = 'CREATED'
          returning *`,
        [tenantId, order.id, body.priority],
      );
      if (updated.rowCount === 0) throw new AppError("CONFLICT", "order was modified concurrently");
      await recordOrderRevision(ctx, tenantId, order.id, principal.userId);
      const [hydrated] = await hydrate([updated.rows[0]!], tenantId);
      return hydrated;
    },
  );

  app.post(
    "/api/v1/orders/:id/allocate",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const orderId = parseIdParam(params.id, "order not found");
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, orderId],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status === "ALLOCATED") {
        const [hydrated] = await hydrate([order], tenantId);
        return hydrated;
      }
      if (order.status !== "CREATED") throw new AppError("CONFLICT", `cannot allocate order in status ${order.status}`);
      return allocateCreatedOrder(ctx, tenantId, order, principal.userId);
    },
  );

  app.post(
    "/api/v1/orders/allocate-batch",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const body = parseBody(AllocateBatchBody, request.body ?? {});
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order
          where tenant_id = $1 and status = 'CREATED'
          order by priority desc, requested_date asc nulls last, created_at asc, id asc
          limit $2`,
        [tenantId, body.limit ?? null],
      );

      const allocated: Order[] = [];
      const skipped: Array<{ id: string; reference: string; reason: string }> = [];
      for (const order of rows) {
        try {
          allocated.push(await allocateCreatedOrder(ctx, tenantId, order, principal.userId));
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          skipped.push({ id: order.id, reference: order.reference, reason: error.message });
        }
      }
      return { allocated, skipped };
    },
  );
}
