import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { CreateOrderInput, ModuleContext, Order, OrderLine, Principal } from "@logistics/contracts";
import {
  AppError,
  CreateOrderInputSchema,
  EventPayloads,
  formatReference,
  PageQuerySchema,
} from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requirePermission,
  withTransaction,
} from "@logistics/module-platform";
import { CsvParseError, parseCsv } from "./csv.ts";
import {
  ImportFormatError,
  issuesMessage,
  MAX_IMPORT_BODY_BYTES,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_ROWS,
  resolveColumns,
  toCreateOrderInput,
  type ImportOrdersResult,
  type ImportRowResult,
} from "./import.ts";

const ListOrdersQuery = PageQuerySchema.extend({
  status: z.string().trim().max(40).optional(),
  customerId: z.string().uuid().optional(),
});

const ImportOrdersBody = z.object({
  csv: z.string().min(1),
});

const CancelOrderBody = z.object({
  reason: z.string().max(500).optional(),
});

const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

interface IdempotencyRow {
  order_id: string;
  request_hash: string;
}

interface CreateOrderOptions {
  idempotency?: {
    key: string;
    requestHash: string;
  };
}

interface OrderRow {
  id: string;
  reference: string;
  customer_id: string;
  warehouse_id: string;
  status: Order["status"];
  requested_date: Date | string | null;
  remark: string | null;
  waybill_no: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface LineRow {
  id: string;
  order_id: string;
  item_id: string;
  item_name: string;
  quantity: number;
  batch: string | null;
  expiry_date: Date | string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
}

function mapLine(row: LineRow): OrderLine {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    quantity: row.quantity,
    batch: row.batch,
    expiryDate: dateOnly(row.expiry_date),
  };
}

function mapOrder(row: OrderRow, lines: OrderLine[], customerName: string, warehouseName: string): Order {
  return {
    id: row.id,
    reference: row.reference,
    customerId: row.customer_id,
    customerName,
    warehouseId: row.warehouse_id,
    warehouseName,
    status: row.status,
    requestedDate: dateOnly(row.requested_date),
    remark: row.remark,
    lineCount: lines.length,
    waybillNo: row.waybill_no,
    lines,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** null means full tenant scope, otherwise the caller is limited to one customer. */
function customerScope(principal: Principal): string | null {
  if (principal.customerId) return principal.customerId;
  if (principal.permissions.includes("orders:read")) return null;
  throw new AppError("FORBIDDEN", "missing permission: orders:read");
}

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

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]));
  }
  return value;
}

function requestHashOf(input: CreateOrderInput): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
}

async function findIdempotency(
  ctx: ModuleContext,
  tenantId: string,
  key: string,
): Promise<IdempotencyRow | null> {
  const { rows } = await ctx.db.query<IdempotencyRow>(
    `select order_id, request_hash from orders.idempotency where tenant_id = $1 and key = $2`,
    [tenantId, key],
  );
  return rows[0] ?? null;
}

async function loadOrderById(ctx: ModuleContext, tenantId: string, orderId: string): Promise<Order | null> {
  const { rows } = await ctx.db.query<OrderRow>(
    `select * from orders.sales_order where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  );
  const row = rows[0];
  if (!row) return null;

  const { rows: lineRows } = await ctx.db.query<LineRow>(
    `select l.*
       from orders.sales_order_line l
       join orders.sales_order o on o.id = l.order_id
      where o.tenant_id = $1 and l.order_id = $2
      order by l.item_name asc`,
    [tenantId, orderId],
  );
  const [customerNames, warehouseNames] = await Promise.all([
    ctx.ports.mdm.customerNames(tenantId, [row.customer_id]),
    ctx.ports.mdm.warehouseNames(tenantId, [row.warehouse_id]),
  ]);
  return mapOrder(
    row,
    lineRows.map(mapLine),
    customerNames.get(row.customer_id) ?? row.customer_id,
    warehouseNames.get(row.warehouse_id) ?? row.warehouse_id,
  );
}

async function createOrderIdempotent(
  ctx: ModuleContext,
  tenantId: string,
  input: CreateOrderInput,
  key: string,
): Promise<Order> {
  const requestHash = requestHashOf(input);
  const existing = await findIdempotency(ctx, tenantId, key);
  if (existing) {
    if (existing.request_hash !== requestHash) {
      throw new AppError("CONFLICT", "idempotency key was already used with a different request");
    }
    const order = await loadOrderById(ctx, tenantId, existing.order_id);
    if (!order) throw new AppError("CONFLICT", "idempotent order no longer exists");
    return order;
  }
  return createOrder(ctx, tenantId, input, { idempotency: { key, requestHash } });
}

/**
 * Shared by single-order creation and CSV import so both paths run exactly the
 * same mdm checks, CreateOrderInput validation and order.created event.
 */
export async function createOrder(
  ctx: ModuleContext,
  tenantId: string,
  input: CreateOrderInput,
  options: CreateOrderOptions = {},
): Promise<Order> {
  const [customer, warehouse] = await Promise.all([
    ctx.ports.mdm.getCustomer(tenantId, input.customerId),
    ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId),
  ]);
  if (!customer) throw new AppError("NOT_FOUND", "customer not found");
  if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");

  const items = await Promise.all(input.lines.map((line) => ctx.ports.mdm.getItem(tenantId, line.itemId)));
  for (const [index, item] of items.entries()) {
    if (!item) throw new AppError("NOT_FOUND", `item not found: ${input.lines[index]?.itemId}`);
  }

  const orderId = randomUUID();
  const reference = formatReference(
    "ORD",
    new Date().getUTCFullYear(),
    await ctx.ports.reference.next(tenantId, "order"),
  );

  return withTransaction(ctx.db, async (client) => {
    if (options.idempotency) {
      const { key, requestHash } = options.idempotency;
      const inserted = await client.query<{ order_id: string }>(
        `insert into orders.idempotency (tenant_id, key, order_id, request_hash)
         values ($1, $2, $3, $4)
         on conflict (tenant_id, key) do nothing
         returning order_id`,
        [tenantId, key, orderId, requestHash],
      );
      if (inserted.rowCount === 0) {
        const { rows } = await client.query<IdempotencyRow>(
          `select order_id, request_hash from orders.idempotency where tenant_id = $1 and key = $2`,
          [tenantId, key],
        );
        const existing = rows[0];
        if (!existing) throw new AppError("INTERNAL", "idempotency record disappeared");
        if (existing.request_hash !== requestHash) {
          throw new AppError("CONFLICT", "idempotency key was already used with a different request");
        }
        const { rows: orderRows } = await client.query<OrderRow>(
          `select * from orders.sales_order where tenant_id = $1 and id = $2`,
          [tenantId, existing.order_id],
        );
        const existingOrder = orderRows[0];
        if (!existingOrder) throw new AppError("CONFLICT", "idempotent order no longer exists");
        const { rows: lineRows } = await client.query<LineRow>(
          `select l.*
             from orders.sales_order_line l
             join orders.sales_order o on o.id = l.order_id
            where o.tenant_id = $1 and l.order_id = $2
            order by l.item_name asc`,
          [tenantId, existing.order_id],
        );
        return mapOrder(existingOrder, lineRows.map(mapLine), customer.name, warehouse.name);
      }
    }

    const { rows } = await client.query<OrderRow>(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date, remark)
       values ($1, $2, $3, $4, $5, 'CREATED', $6, $7)
       returning *`,
      [
        orderId,
        tenantId,
        reference,
        input.customerId,
        input.warehouseId,
        input.requestedDate ?? null,
        input.remark ?? null,
      ],
    );
    const row = rows[0]!;
    const lines: OrderLine[] = [];
    for (const [index, line] of input.lines.entries()) {
      const item = items[index]!;
      const { rows: lineRows } = await client.query<LineRow>(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity, batch, expiry_date)
         values ($1, $2, $3, $4, $5, $6, $7) returning *`,
        [
          randomUUID(),
          orderId,
          line.itemId,
          item.name,
          line.quantity,
          line.batch ?? null,
          line.expiryDate ?? null,
        ],
      );
      lines.push(mapLine(lineRows[0]!));
    }
    await ctx.events.publish(client, {
      name: "order.created",
      tenantId,
      payload: EventPayloads["order.created"].parse({
        orderId,
        reference,
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        lineCount: lines.length,
      }),
    });
    return mapOrder(row, lines, customer.name, warehouse.name);
  });
}

export function registerOrderRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;

  async function loadLines(tenantId: string, orderIds: string[]): Promise<Map<string, OrderLine[]>> {
    const out = new Map<string, OrderLine[]>();
    if (orderIds.length === 0) return out;
    const { rows } = await db.query<LineRow>(
      `select l.*
         from orders.sales_order_line l
         join orders.sales_order o on o.id = l.order_id
        where o.tenant_id = $1 and l.order_id = any($2::uuid[])
        order by l.item_name asc`,
      [tenantId, orderIds],
    );
    for (const row of rows) {
      const list = out.get(row.order_id) ?? [];
      list.push(mapLine(row));
      out.set(row.order_id, list);
    }
    return out;
  }

  async function hydrate(rows: OrderRow[], tenantId: string): Promise<Order[]> {
    const orderIds = rows.map((r) => r.id);
    const [lines, customerNames, warehouseNames] = await Promise.all([
      loadLines(tenantId, orderIds),
      ctx.ports.mdm.customerNames(tenantId, [...new Set(rows.map((r) => r.customer_id))]),
      ctx.ports.mdm.warehouseNames(tenantId, [...new Set(rows.map((r) => r.warehouse_id))]),
    ]);
    return rows.map((row) =>
      mapOrder(
        row,
        lines.get(row.id) ?? [],
        customerNames.get(row.customer_id) ?? row.customer_id,
        warehouseNames.get(row.warehouse_id) ?? row.warehouse_id,
      ),
    );
  }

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

  app.post(
    "/api/v1/orders/import",
    { preHandler: [requirePermission("orders:write")], bodyLimit: MAX_IMPORT_BODY_BYTES },
    async (request) => {
      const tenantId = principalOf(request).tenantId;
      const body = parseBody(ImportOrdersBody, request.body);
      if (Buffer.byteLength(body.csv, "utf8") > MAX_IMPORT_CSV_BYTES) {
        throw new AppError("VALIDATION_FAILED", `csv exceeds ${MAX_IMPORT_CSV_BYTES} bytes`);
      }

      const parsed = (() => {
        try {
          return parseCsv(body.csv);
        } catch (error) {
          if (error instanceof CsvParseError) throw new AppError("VALIDATION_FAILED", error.message);
          throw error;
        }
      })();
      if (parsed.header.length === 0) {
        throw new AppError("VALIDATION_FAILED", "csv must start with a header row");
      }
      if (parsed.records.length === 0) {
        throw new AppError("VALIDATION_FAILED", "csv contains no data rows");
      }
      if (parsed.records.length > MAX_IMPORT_ROWS) {
        throw new AppError(
          "VALIDATION_FAILED",
          `csv has ${parsed.records.length} data rows; maximum is ${MAX_IMPORT_ROWS}`,
        );
      }

      const columns = (() => {
        try {
          return resolveColumns(parsed.header);
        } catch (error) {
          if (error instanceof ImportFormatError) throw new AppError("VALIDATION_FAILED", error.message);
          throw error;
        }
      })();

      const rows: ImportRowResult[] = [];
      for (const record of parsed.records) {
        const converted = toCreateOrderInput(record, columns);
        if (!converted.ok) {
          rows.push({
            row: record.line,
            status: "failed",
            error: {
              code: "VALIDATION_FAILED",
              message: issuesMessage(converted.issues),
              details: converted.issues,
            },
          });
          continue;
        }

        try {
          const order = await createOrder(ctx, tenantId, converted.input);
          rows.push({
            row: record.line,
            status: "imported",
            orderId: order.id,
            reference: order.reference,
          });
        } catch (error) {
          if (error instanceof AppError) {
            rows.push({
              row: record.line,
              status: "failed",
              error: { code: error.code, message: error.message, details: error.details },
            });
          } else {
            request.log.error({ err: error, row: record.line }, "order import row failed");
            rows.push({
              row: record.line,
              status: "failed",
              error: { code: "INTERNAL", message: "internal error" },
            });
          }
        }
      }

      const imported = rows.filter((row) => row.status === "imported").length;
      return {
        total: rows.length,
        imported,
        failed: rows.length - imported,
        rows,
      } satisfies ImportOrdersResult;
    },
  );

  app.get("/api/v1/orders", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const query = parseQuery(ListOrdersQuery, request.query);
    const status = query.status ?? "";
    const like = `%${query.q ?? ""}%`;
    const customerFilter = query.customerId ?? null;
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1
          and ($2 = '' or status = $2)
          and ($3::uuid is null or customer_id = $3)
          and ($4 = '%%' or reference ilike $4)
          and ($5::uuid is null or customer_id = $5)
        order by created_at desc
        limit $6 offset $7`,
      [
        principal.tenantId,
        status,
        scope,
        like,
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
          and ($4 = '%%' or reference ilike $4)
          and ($5::uuid is null or customer_id = $5)`,
      [principal.tenantId, status, scope, like, customerFilter],
    );
    const items = await hydrate(rows, principal.tenantId);
    return { items, page: query.page ?? 1, pageSize: query.pageSize ?? 20, total: Number(countRows[0]?.["total"] ?? 0) };
  });

  app.get("/api/v1/orders/:id", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const params = request.params as { id: string };
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and ($3::uuid is null or customer_id = $3)`,
      [principal.tenantId, params.id, scope],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "order not found");
    const [order] = await hydrate([row], principal.tenantId);
    return order;
  });

  app.post(
    "/api/v1/orders/:id/allocate",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const tenantId = principalOf(request).tenantId;
      const params = request.params as { id: string };
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status === "ALLOCATED") {
        const [hydrated] = await hydrate([order], tenantId);
        return hydrated;
      }
      if (order.status !== "CREATED") throw new AppError("CONFLICT", `cannot allocate order in status ${order.status}`);

      const { rows: lineRows } = await db.query<LineRow>(
        `select * from orders.sales_order_line where order_id = $1 order by item_name asc`,
        [order.id],
      );
      const lines = lineRows.map((line) => ({
        itemId: line.item_id,
        quantity: line.quantity,
        ...(line.batch ? { batch: line.batch } : {}),
        ...(line.expiry_date ? { expiryDate: dateOnly(line.expiry_date) ?? undefined } : {}),
      }));

      const check = await ctx.ports.stock.checkAvailability(tenantId, order.warehouse_id, lines);
      if (!check.ok) {
        throw new AppError("UNPROCESSABLE", "insufficient stock", check.shortages);
      }
      await ctx.ports.stock.allocate(tenantId, order.id, order.warehouse_id, lines);

      const updated = await db.query<OrderRow>(
        `update orders.sales_order set status = 'ALLOCATED', updated_at = now()
          where tenant_id = $1 and id = $2 and status = 'CREATED' returning *`,
        [tenantId, order.id],
      );
      if (updated.rowCount === 0) {
        await ctx.ports.stock.release(tenantId, order.id);
        throw new AppError("CONFLICT", "order was modified concurrently");
      }
      await ctx.events.publish(db, {
        name: "order.allocated",
        tenantId,
        payload: EventPayloads["order.allocated"].parse({ orderId: order.id, reference: order.reference }),
      });
      const [hydrated] = await hydrate([updated.rows[0]!], tenantId);
      return hydrated;
    },
  );

  app.post(
    "/api/v1/orders/:id/ship",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const tenantId = principalOf(request).tenantId;
      const params = request.params as { id: string };
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status !== "ALLOCATED") {
        throw new AppError("CONFLICT", `cannot ship order in status ${order.status}`);
      }

      const [warehouse, customer, carrier] = await Promise.all([
        ctx.ports.mdm.getWarehouse(tenantId, order.warehouse_id),
        ctx.ports.mdm.getCustomer(tenantId, order.customer_id),
        ctx.ports.mdm.getDefaultCarrier(tenantId),
      ]);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      if (!carrier) throw new AppError("UNPROCESSABLE", "no active carrier configured");

      const shipment = await ctx.ports.outbound.createShipment({
        tenantId,
        orderId: order.id,
        warehouseId: order.warehouse_id,
      });
      const waybill = await ctx.ports.transport.createWaybill({
        tenantId,
        payload: {
          orderId: order.id,
          customerId: order.customer_id,
          originCity: warehouse.city,
          destinationCity: customer.city ?? warehouse.city,
          carrierId: carrier.id,
          carrierName: carrier.name,
        },
      });
      await ctx.ports.outbound.markDispatched(tenantId, shipment.id);
      await ctx.ports.stock.commit(tenantId, order.id);

      const { rows: updatedRows } = await db.query<OrderRow>(
        `update orders.sales_order set status = 'SHIPPED', waybill_no = $3, updated_at = now()
          where tenant_id = $1 and id = $2 returning *`,
        [tenantId, order.id, waybill.waybillNo],
      );
      await ctx.events.publish(db, {
        name: "order.shipped",
        tenantId,
        payload: EventPayloads["order.shipped"].parse({
          orderId: order.id,
          reference: order.reference,
          shipmentId: shipment.id,
          waybillNo: waybill.waybillNo,
        }),
      });
      const [hydrated] = await hydrate([updatedRows[0]!], tenantId);
      return hydrated;
    },
  );

  app.post(
    "/api/v1/orders/:id/cancel",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const body = parseBody(CancelOrderBody, request.body ?? {});
      const reason = body.reason;
      const params = request.params as { id: string };
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
      );
      const order = rows[0];
      if (!order) throw new AppError("NOT_FOUND", "order not found");
      if (order.status === "CANCELLED") return { ok: true };
      if (order.status === "SHIPPED" || order.status === "DELIVERED") {
        throw new AppError("CONFLICT", `cannot cancel order in status ${order.status}`);
      }
      if (order.status === "ALLOCATED") {
        await ctx.ports.stock.release(tenantId, order.id);
      }
      await db.query(
        `update orders.sales_order set status = 'CANCELLED', updated_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, order.id],
      );
      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "order.cancel",
        entity: "order",
        entityId: order.id,
        data: reason === undefined ? {} : { reason },
      });
      await ctx.events.publish(db, {
        name: "order.cancelled",
        tenantId,
        payload: EventPayloads["order.cancelled"].parse({
          orderId: order.id,
          reference: order.reference,
          ...(reason === undefined ? {} : { reason }),
        }),
      });
      return { ok: true };
    },
  );
}
