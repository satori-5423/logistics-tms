import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  CreateOrderInput,
  Customer,
  Db,
  Item,
  ModuleContext,
  Order,
  OrderLine,
  OrderLineInput,
  Principal,
  Warehouse,
} from "@logistics/contracts";
import {
  AppError,
  EventPayloads,
  formatReference,
  IdSchema,
  OrderLineInputSchema,
  PageQuerySchema,
} from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { recordOrderRevision } from "../revisions.ts";

export const ListOrdersQuery = PageQuerySchema.extend({
  status: z.string().trim().max(40).optional(),
  customerId: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

export const SourceOrdersBody = z.object({
  lines: z.array(OrderLineInputSchema).min(1).max(500),
});

export interface IdempotencyRow {
  order_id: string;
  request_hash: string;
}

export interface PreparedOrder {
  customer: Customer;
  warehouse: Warehouse;
  items: Item[];
}

export interface CreateOrderOptions {
  idempotency?: {
    key: string;
    requestHash: string;
  };
  reference?: string;
  prepared?: PreparedOrder;
}

export interface OrderRow {
  id: string;
  reference: string;
  customer_id: string;
  warehouse_id: string;
  status: Order["status"];
  priority: number;
  requested_date: Date | string | null;
  remark: string | null;
  approval_note?: string | null;
  waybill_no: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface LineRow {
  id: string;
  order_id: string;
  item_id: string;
  item_name: string;
  quantity: number;
  batch: string | null;
  expiry_date: Date | string | null;
}

export function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Validate a UUID route parameter before it reaches a uuid-typed query parameter. */
export function parseIdParam(value: string, notFoundMessage: string): string {
  const parsed = IdSchema.safeParse(value);
  if (!parsed.success) throw new AppError("NOT_FOUND", notFoundMessage);
  return parsed.data;
}

export function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export function mapLine(row: LineRow): OrderLine {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    quantity: row.quantity,
    batch: row.batch,
    expiryDate: dateOnly(row.expiry_date),
  };
}

export function mapOrder(row: OrderRow, lines: OrderLine[], customerName: string, warehouseName: string): Order {
  return {
    id: row.id,
    reference: row.reference,
    customerId: row.customer_id,
    customerName,
    warehouseId: row.warehouse_id,
    warehouseName,
    status: row.status,
    priority: row.priority ?? 0,
    requestedDate: dateOnly(row.requested_date),
    remark: row.remark,
    approvalNote: row.approval_note ?? null,
    lineCount: lines.length,
    waybillNo: row.waybill_no,
    lines,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** null means full tenant scope, otherwise the caller is limited to one customer. */
export function customerScope(principal: Principal): string | null {
  if (principal.customerId) return principal.customerId;
  if (principal.permissions.includes("orders:read")) return null;
  throw new AppError("FORBIDDEN", "missing permission: orders:read");
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]));
  }
  return value;
}

export function requestHashOf(input: CreateOrderInput): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
}

export async function findIdempotency(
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

export async function customerIdsMatching(ctx: ModuleContext, tenantId: string, term: string): Promise<string[]> {
  const { rows } = await ctx.db.query<{ customer_id: string }>(
    `select distinct customer_id from orders.sales_order where tenant_id = $1`,
    [tenantId],
  );
  if (rows.length === 0) return [];

  const needle = term.toLowerCase();
  const customers = await Promise.all(
    rows.map((row) => ctx.ports.mdm.getCustomer(tenantId, row.customer_id)),
  );
  return customers
    .filter(
      (customer) =>
        customer !== null &&
        (customer.code.toLowerCase().includes(needle) || customer.name.toLowerCase().includes(needle)),
    )
    .map((customer) => customer!.id);
}

export async function loadOrderById(ctx: ModuleContext, tenantId: string, orderId: string): Promise<Order | null> {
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

export async function createOrderIdempotent(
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

export async function prepareOrder(ctx: ModuleContext, tenantId: string, input: CreateOrderInput): Promise<PreparedOrder> {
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

  return { customer, warehouse, items: items as Item[] };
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
  const prepared = options.prepared ?? (await prepareOrder(ctx, tenantId, input));
  const orderId = randomUUID();
  const reference =
    options.reference ??
    formatReference(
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
        return mapOrder(existingOrder, lineRows.map(mapLine), prepared.customer.name, prepared.warehouse.name);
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
      const item = prepared.items[index]!;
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
    return mapOrder(row, lines, prepared.customer.name, prepared.warehouse.name);
  });
}

export async function allocateCreatedOrder(
  ctx: ModuleContext,
  tenantId: string,
  order: OrderRow,
  actorUserId?: string,
): Promise<Order> {
  const { rows: lineRows } = await ctx.db.query<LineRow>(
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

  const updated = await ctx.db.query<OrderRow>(
    `update orders.sales_order set status = 'ALLOCATED', updated_at = now()
      where tenant_id = $1 and id = $2 and status = 'CREATED' returning *`,
    [tenantId, order.id],
  );
  if (updated.rowCount === 0) {
    await ctx.ports.stock.release(tenantId, order.id);
    throw new AppError("CONFLICT", "order was modified concurrently");
  }
  await ctx.events.publish(ctx.db, {
    name: "order.allocated",
    tenantId,
    payload: EventPayloads["order.allocated"].parse({ orderId: order.id, reference: order.reference }),
  });
  await recordOrderRevision(ctx, tenantId, order.id, actorUserId);
  const hydrated = await loadOrderById(ctx, tenantId, order.id);
  if (!hydrated) throw new AppError("INTERNAL", "allocated order could not be loaded");
  return hydrated;
}

export function aggregateSourceLines(lines: OrderLineInput[]): OrderLineInput[] {
  const aggregated = new Map<string, OrderLineInput>();
  for (const line of lines) {
    const key = `${line.itemId}|${line.batch ?? ""}`;
    const existing = aggregated.get(key);
    if (existing) {
      existing.quantity += line.quantity;
    } else {
      aggregated.set(key, { ...line });
    }
  }
  return [...aggregated.values()];
}

async function rankSourceWarehouses(ctx: ModuleContext, tenantId: string, lines: OrderLineInput[]) {
  const listWarehouses = ctx.ports.mdm.listWarehouses;
  if (!listWarehouses) {
    throw new AppError("UNPROCESSABLE", "warehouse sourcing is unavailable");
  }

  const warehouses = (await listWarehouses(tenantId)).filter((warehouse) => warehouse.active);
  const aggregatedLines = aggregateSourceLines(lines);
  const items = [];
  for (const warehouse of warehouses) {
    const check = await ctx.ports.stock.checkAvailability(tenantId, warehouse.id, aggregatedLines);
    const shortageTotal = check.shortages.reduce(
      (total, shortage) => total + Math.max(0, shortage.requested - shortage.available),
      0,
    );
    items.push({
      warehouse,
      available: check.ok,
      shortages: check.shortages,
      shortageTotal,
    });
  }

  items.sort((left, right) => {
    if (left.available !== right.available) return left.available ? -1 : 1;
    if (left.shortageTotal !== right.shortageTotal) return left.shortageTotal - right.shortageTotal;
    return left.warehouse.name.localeCompare(right.warehouse.name);
  });

  return items;
}

export async function sourceWarehouses(ctx: ModuleContext, tenantId: string, lines: OrderLineInput[]) {
  const items = await rankSourceWarehouses(ctx, tenantId, lines);
  return {
    items: items.map((item) => ({
      warehouse: item.warehouse,
      available: item.available,
      shortages: item.shortages,
    })),
  };
}

/** Customer-facing sourcing hides raw stock levels and exact shortages. */
export async function sourceWarehousesForCustomer(
  ctx: ModuleContext,
  tenantId: string,
  lines: OrderLineInput[],
) {
  const items = await rankSourceWarehouses(ctx, tenantId, lines);
  return {
    items: items.map((item) => ({
      warehouse: item.warehouse,
      available: item.available,
    })),
  };
}

export interface RouteRuntime {
  ctx: ModuleContext;
  db: Db;
  loadLines(tenantId: string, orderIds: string[]): Promise<Map<string, OrderLine[]>>;
  hydrate(rows: OrderRow[], tenantId: string): Promise<Order[]>;
  loadVisibleOrder(principal: Principal, orderId: string): Promise<OrderRow>;
}

export function createRouteRuntime(ctx: ModuleContext): RouteRuntime {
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

  async function loadVisibleOrder(principal: Principal, orderId: string): Promise<OrderRow> {
    const scope = customerScope(principal);
    const id = parseIdParam(orderId, "order not found");
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and ($3::uuid is null or customer_id = $3)`,
      [principal.tenantId, id, scope],
    );
    const order = rows[0];
    if (!order) throw new AppError("NOT_FOUND", "order not found");
    return order;
  }

  return { ctx, db, loadLines, hydrate, loadVisibleOrder };
}
