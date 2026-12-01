import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type {
  ApiErrorCode,
  CreateOrderInput,
  Customer,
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
  CreateOrderInputSchema,
  DateOnlySchema,
  EventPayloads,
  formatReference,
  OrderLineInputSchema,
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
import { CsvParseError, parseCsv, type CsvRecord } from "./csv.ts";
import { mapRevision, recordOrderRevision, type RevisionRow } from "./revisions.ts";
import {
  ImportFormatError,
  MAX_IMPORT_BODY_BYTES,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_ROWS,
  resolveColumns,
  toCreateOrderInput,
  type ImportOrdersResult,
  type ImportRowResult,
  type ImportValidationReport,
  type ImportValidationRow,
} from "./import.ts";

const ListOrdersQuery = PageQuerySchema.extend({
  status: z.string().trim().max(40).optional(),
  customerId: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

const ImportOrdersBody = z.object({
  csv: z.string().min(1),
  dryRun: z.boolean().optional(),
});

const ImportOrdersQuery = z.object({
  dryRun: z.enum(["true", "false"]).optional(),
});

const CustomerCreateOrderBody = CreateOrderInputSchema.omit({ customerId: true });
const CustomerDraftBody = CreateOrderInputSchema.omit({ customerId: true });
const CustomerDraftUpdateBody = CustomerDraftBody.partial().extend({
  requestedDate: DateOnlySchema.nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
});

const RejectOrderBody = z.object({
  reason: z.string().max(500).optional(),
});

type CustomerDraftInput = z.infer<typeof CustomerDraftBody>;
type CustomerDraftUpdateInput = z.infer<typeof CustomerDraftUpdateBody>;

const CancelOrderBody = z.object({
  reason: z.string().max(500).optional(),
});

const SplitOrderBody = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.string().uuid(),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(500),
});

const MergeOrdersBody = z.object({
  orderIds: z.array(z.string().uuid()).min(2).max(100),
});

const UpdateOrderPriorityBody = z.object({
  priority: z.number().int().min(0).max(100),
});

const AllocateBatchBody = z.object({
  limit: z.number().int().positive().max(500).optional(),
});

const SourceOrdersBody = z.object({
  lines: z.array(OrderLineInputSchema).min(1).max(500),
});

const CadenceSchema = z.enum(["DAILY", "WEEKLY", "MONTHLY"]);
type Cadence = z.infer<typeof CadenceSchema>;

const CreateOrderTemplateBody = z.object({
  name: z.string().trim().min(1).max(200),
  cadence: CadenceSchema,
  nextRunOn: DateOnlySchema,
  payload: CreateOrderInputSchema,
  active: z.boolean().optional(),
});

const UpdateOrderTemplateBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  cadence: CadenceSchema.optional(),
  nextRunOn: DateOnlySchema.optional(),
  payload: CreateOrderInputSchema.optional(),
  active: z.boolean().optional(),
});

const DueTemplatesQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

const AttachmentKindSchema = z.enum(["CONTRACT", "PACKING_LIST", "OTHER"]);
type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

const CreateOrderAttachmentBody = z.object({
  fileId: z.string().uuid(),
  kind: AttachmentKindSchema.optional(),
});

const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

interface IdempotencyRow {
  order_id: string;
  request_hash: string;
}

interface PreparedOrder {
  customer: Customer;
  warehouse: Warehouse;
  items: Item[];
}

interface CreateOrderOptions {
  idempotency?: {
    key: string;
    requestHash: string;
  };
  reference?: string;
  prepared?: PreparedOrder;
}

interface OrderRow {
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

interface LineRow {
  id: string;
  order_id: string;
  item_id: string;
  item_name: string;
  quantity: number;
  batch: string | null;
  expiry_date: Date | string | null;
}

interface OrderTemplateRow {
  id: string;
  tenant_id: string;
  name: string;
  customer_id: string;
  warehouse_id: string;
  cadence: Cadence;
  next_run_on: Date | string;
  payload: unknown;
  active: boolean;
  created_at: Date | string;
}

interface OrderAttachmentRow {
  id: string;
  tenant_id: string;
  order_id: string;
  file_id: string;
  kind: AttachmentKind;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addCadence(date: string, cadence: Cadence): string {
  const [year, month, day] = date.split("-").map(Number);
  if (cadence === "DAILY") return formatDate(new Date(Date.UTC(year!, month! - 1, day! + 1)));
  if (cadence === "WEEKLY") return formatDate(new Date(Date.UTC(year!, month! - 1, day! + 7)));

  const targetMonth = new Date(Date.UTC(year!, month!, 1));
  const targetYear = targetMonth.getUTCFullYear();
  const targetMonthIndex = targetMonth.getUTCMonth();
  const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  return formatDate(new Date(Date.UTC(targetYear, targetMonthIndex, Math.min(day!, lastDay))));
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

function mapOrderTemplate(row: OrderTemplateRow) {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customer_id,
    warehouseId: row.warehouse_id,
    cadence: row.cadence,
    nextRunOn: dateOnly(row.next_run_on),
    payload: row.payload,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function mapOrderAttachment(row: OrderAttachmentRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    fileId: row.file_id,
    kind: row.kind,
    createdAt: iso(row.created_at),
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
function customerScope(principal: Principal): string | null {
  if (principal.customerId) return principal.customerId;
  if (principal.permissions.includes("orders:read")) return null;
  throw new AppError("FORBIDDEN", "missing permission: orders:read");
}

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

async function customerIdsMatching(ctx: ModuleContext, tenantId: string, term: string): Promise<string[]> {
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

async function prepareOrder(ctx: ModuleContext, tenantId: string, input: CreateOrderInput): Promise<PreparedOrder> {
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

async function allocateCreatedOrder(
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

function aggregateSourceLines(lines: OrderLineInput[]): OrderLineInput[] {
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

async function sourceWarehouses(ctx: ModuleContext, tenantId: string, lines: OrderLineInput[]) {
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

  return {
    items: items.map((item) => ({
      warehouse: item.warehouse,
      available: item.available,
      shortages: item.shortages,
    })),
  };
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

type ImportColumns = Parameters<typeof toCreateOrderInput>[1];

interface ValidImportRow {
  record: CsvRecord;
  input: CreateOrderInput;
  reference?: string;
  prepared: PreparedOrder;
}

interface ImportRowFailure {
  code: ApiErrorCode;
  message: string;
  details?: unknown;
}

async function validateImportRows(
  ctx: ModuleContext,
  tenantId: string,
  records: CsvRecord[],
  columns: ImportColumns,
): Promise<{
  report: ImportValidationReport;
  valid: ValidImportRow[];
  invalid: Map<number, ImportRowFailure>;
}> {
  const rowsByLine = new Map<number, ImportValidationRow>();
  const invalid = new Map<number, ImportRowFailure>();
  const candidates: Array<{ record: CsvRecord; input: CreateOrderInput; reference?: string }> = [];

  for (const record of records) {
    const converted = toCreateOrderInput(record, columns);
    if (!converted.ok) {
      const errors = converted.issues.map((issue) =>
        issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      );
      const message = errors.join("; ");
      rowsByLine.set(record.line, { line: record.line, status: "INVALID", errors });
      invalid.set(record.line, { code: "VALIDATION_FAILED", message, details: converted.issues });
      continue;
    }
    candidates.push({
      record,
      input: converted.input,
      ...(converted.reference ? { reference: converted.reference } : {}),
    });
  }

  const seenReferences = new Set<string>();
  const uniqueCandidates: typeof candidates = [];
  for (const candidate of candidates) {
    if (!candidate.reference) {
      uniqueCandidates.push(candidate);
      continue;
    }
    if (seenReferences.has(candidate.reference)) {
      const message = `duplicate order reference: ${candidate.reference}`;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [message],
        reference: candidate.reference,
      });
      invalid.set(candidate.record.line, { code: "VALIDATION_FAILED", message });
      continue;
    }
    seenReferences.add(candidate.reference);
    uniqueCandidates.push(candidate);
  }

  const existingReferences = new Set<string>();
  if (seenReferences.size > 0) {
    const { rows } = await ctx.db.query<{ reference: string }>(
      `select reference from orders.sales_order where tenant_id = $1 and reference = any($2::text[])`,
      [tenantId, [...seenReferences]],
    );
    for (const row of rows) existingReferences.add(row.reference);
  }

  const valid: ValidImportRow[] = [];
  for (const candidate of uniqueCandidates) {
    if (candidate.reference && existingReferences.has(candidate.reference)) {
      const message = `order reference already exists: ${candidate.reference}`;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [message],
        reference: candidate.reference,
      });
      invalid.set(candidate.record.line, { code: "CONFLICT", message });
      continue;
    }

    try {
      const prepared = await prepareOrder(ctx, tenantId, candidate.input);
      valid.push({ ...candidate, prepared });
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "VALID",
        errors: [],
        ...(candidate.reference ? { reference: candidate.reference } : {}),
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [error.message],
        ...(candidate.reference ? { reference: candidate.reference } : {}),
      });
      invalid.set(candidate.record.line, {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      });
    }
  }

  const rows = records.map((record) => rowsByLine.get(record.line)!);
  const validCount = rows.filter((row) => row.status === "VALID").length;
  return {
    report: {
      total: rows.length,
      valid: validCount,
      invalid: rows.length - validCount,
      rows,
    },
    valid,
    invalid,
  };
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

  async function loadVisibleOrder(principal: Principal, orderId: string): Promise<OrderRow> {
    const scope = customerScope(principal);
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and ($3::uuid is null or customer_id = $3)`,
      [principal.tenantId, orderId, scope],
    );
    const order = rows[0];
    if (!order) throw new AppError("NOT_FOUND", "order not found");
    return order;
  }

  async function auditTemplate(
    principal: Principal,
    action: string,
    templateId: string,
    data: unknown,
  ): Promise<void> {
    await ctx.ports.audit.record({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action,
      entity: "order_template",
      entityId: templateId,
      data,
    });
  }

  async function ensureOrderExists(tenantId: string, orderId: string): Promise<void> {
    if (!z.string().uuid().safeParse(orderId).success) throw new AppError("NOT_FOUND", "order not found");
    const { rows } = await db.query<{ id: string }>(
      `select id from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantId, orderId],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", "order not found");
  }

  async function auditAttachment(
    principal: Principal,
    action: string,
    attachmentId: string,
    data: unknown,
  ): Promise<void> {
    await ctx.ports.audit.record({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action,
      entity: "order_attachment",
      entityId: attachmentId,
      data,
    });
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

  async function handleImport(request: FastifyRequest, dryRun: boolean) {
    const tenantId = principalOf(request).tenantId;
    const body = parseBody(ImportOrdersBody, request.body);
    const shouldDryRun = dryRun || body.dryRun === true;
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

    const validation = await validateImportRows(ctx, tenantId, parsed.records, columns);
    if (shouldDryRun) return validation.report;

    const validByLine = new Map(validation.valid.map((row) => [row.record.line, row]));
    const rows: ImportRowResult[] = [];
    for (const reportRow of validation.report.rows) {
      if (reportRow.status === "INVALID") {
        const failure = validation.invalid.get(reportRow.line)!;
        rows.push({ row: reportRow.line, status: "failed", error: failure });
        continue;
      }

      const candidate = validByLine.get(reportRow.line)!;
      try {
        const order = await createOrder(ctx, tenantId, candidate.input, {
          prepared: candidate.prepared,
          ...(candidate.reference ? { reference: candidate.reference } : {}),
        });
        rows.push({
          row: reportRow.line,
          status: "imported",
          orderId: order.id,
          reference: order.reference,
        });
      } catch (error) {
        if (error instanceof AppError) {
          rows.push({
            row: reportRow.line,
            status: "failed",
            error: {
              code: error.code,
              message: error.message,
              ...(error.details === undefined ? {} : { details: error.details }),
            },
          });
        } else {
          request.log.error({ err: error, row: reportRow.line }, "order import row failed");
          rows.push({
            row: reportRow.line,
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
  }

  app.post(
    "/api/v1/orders/import",
    { preHandler: [requirePermission("orders:write")], bodyLimit: MAX_IMPORT_BODY_BYTES },
    async (request) => {
      const query = parseQuery(ImportOrdersQuery, request.query);
      return handleImport(request, query.dryRun === "true");
    },
  );

  app.post(
    "/api/v1/orders/import/validate",
    { preHandler: [requirePermission("orders:write")], bodyLimit: MAX_IMPORT_BODY_BYTES },
    async (request) => handleImport(request, true),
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
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and customer_id = $3`,
      [principal.tenantId, params.id, customerId],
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

  app.post("/api/v1/customer/orders/source", { preHandler: [requireAuth()] }, async (request) => {
    const { principal } = requireCustomerPrincipal(request);
    const body = parseBody(SourceOrdersBody, request.body);
    return sourceWarehouses(ctx, principal.tenantId, body.lines);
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
    const body = parseBody(CustomerDraftUpdateBody, request.body);
    return updateCustomerDraft(ctx, principal.tenantId, customerId, params.id, body);
  });

  app.post("/api/v1/customer/orders/:id/submit", { preHandler: [requireAuth()] }, async (request) => {
    const { principal, customerId } = requireCustomerPrincipal(request);
    const params = request.params as { id: string };
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order
        where tenant_id = $1 and id = $2 and customer_id = $3`,
      [principal.tenantId, params.id, customerId],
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

  app.post(
    "/api/v1/orders/:id/approve",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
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
      const body = parseBody(RejectOrderBody, request.body ?? {});
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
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

  app.get("/api/v1/orders/:id/revisions", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    await loadVisibleOrder(principal, params.id);

    const { rows } = await db.query<RevisionRow>(
      `select id, order_id, revision, snapshot, actor_user_id, created_at
         from orders.order_revision
        where tenant_id = $1 and order_id = $2
        order by revision desc`,
      [principal.tenantId, params.id],
    );
    return { items: rows.map(mapRevision) };
  });

  app.get("/api/v1/orders/:id/revisions/:revision", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string; revision: string };
    await loadVisibleOrder(principal, params.id);

    const revision = Number(params.revision);
    if (!Number.isInteger(revision) || revision < 1) throw new AppError("NOT_FOUND", "revision not found");
    const { rows } = await db.query<RevisionRow>(
      `select id, order_id, revision, snapshot, actor_user_id, created_at
         from orders.order_revision
        where tenant_id = $1 and order_id = $2 and revision = $3`,
      [principal.tenantId, params.id, revision],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "revision not found");
    return mapRevision(row);
  });

  app.get("/api/v1/orders/:id/timeline", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const order = await loadVisibleOrder(principal, params.id);

    const [{ rows: revisionRows }, { rows: countRows }] = await Promise.all([
      db.query<RevisionRow>(
        `select id, order_id, revision, snapshot, actor_user_id, created_at
           from orders.order_revision
          where tenant_id = $1 and order_id = $2
          order by revision asc`,
        [principal.tenantId, params.id],
      ),
      db.query<{ total: number }>(
        `select count(*)::int as total from orders.sales_order_line where order_id = $1`,
        [params.id],
      ),
    ]);

    const items = [
      {
        type: "CREATED",
        revision: null,
        createdAt: iso(order.created_at),
        actorUserId: null,
        status: "CREATED" as const,
        lineCount: Number(countRows[0]?.total ?? 0),
        waybillNo: null,
      },
      ...revisionRows.map((row) => {
        const snapshot = (row.snapshot ?? {}) as {
          status?: Order["status"];
          lineCount?: number;
          waybillNo?: string | null;
        };
        return {
          type: "REVISION" as const,
          revision: row.revision,
          createdAt: iso(row.created_at),
          actorUserId: row.actor_user_id,
          status: snapshot.status ?? ("CREATED" as const),
          lineCount: Number(snapshot.lineCount ?? 0),
          waybillNo: snapshot.waybillNo ?? null,
        };
      }),
    ];

    return { items };
  });

  app.patch(
    "/api/v1/orders/:id/priority",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const body = parseBody(UpdateOrderPriorityBody, request.body);
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, params.id],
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

  app.post(
    "/api/v1/orders/:id/ship",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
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
      await recordOrderRevision(ctx, tenantId, order.id, principal.userId);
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
      await recordOrderRevision(ctx, tenantId, order.id, principal.userId);
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/orders/:id/split",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const body = parseBody(SplitOrderBody, request.body);

      const requested = new Map<string, number>();
      for (const line of body.lines) {
        if (requested.has(line.lineId)) {
          throw new AppError("VALIDATION_FAILED", `duplicate lineId: ${line.lineId}`);
        }
        requested.set(line.lineId, line.quantity);
      }

      const newOrderId = randomUUID();
      const newReference = formatReference(
        "ORD",
        new Date().getUTCFullYear(),
        await ctx.ports.reference.next(tenantId, "order"),
      );

      const result = await withTransaction(db, async (client) => {
        const { rows: orderRows } = await client.query<OrderRow>(
          `select * from orders.sales_order where tenant_id = $1 and id = $2 for update`,
          [tenantId, params.id],
        );
        const source = orderRows[0];
        if (!source) throw new AppError("NOT_FOUND", "order not found");
        if (source.status !== "CREATED") {
          throw new AppError("CONFLICT", `cannot split order in status ${source.status}`);
        }

        const { rows: lineRows } = await client.query<LineRow>(
          `select * from orders.sales_order_line where order_id = $1 order by item_name asc for update`,
          [source.id],
        );
        const linesById = new Map(lineRows.map((line) => [line.id, line]));
        for (const [lineId, quantity] of requested) {
          const line = linesById.get(lineId);
          if (!line) throw new AppError("VALIDATION_FAILED", `line not found in order: ${lineId}`);
          if (quantity > line.quantity) {
            throw new AppError(
              "VALIDATION_FAILED",
              `quantity exceeds line ${lineId}: requested ${quantity}, available ${line.quantity}`,
            );
          }
        }

        const remaining = lineRows.filter((line) => line.quantity - (requested.get(line.id) ?? 0) > 0);
        if (remaining.length === 0) {
          throw new AppError("UNPROCESSABLE", "split must leave at least one line on the original order");
        }

        await client.query(
          `insert into orders.sales_order
             (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date, remark)
           values ($1, $2, $3, $4, $5, 'CREATED', $6, $7)`,
          [
            newOrderId,
            tenantId,
            newReference,
            source.customer_id,
            source.warehouse_id,
            dateOnly(source.requested_date),
            source.remark,
          ],
        );

        let newLineCount = 0;
        for (const [lineId, quantity] of requested) {
          const line = linesById.get(lineId)!;
          await client.query(
            `insert into orders.sales_order_line
               (id, order_id, item_id, item_name, quantity, batch, expiry_date)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [randomUUID(), newOrderId, line.item_id, line.item_name, quantity, line.batch, dateOnly(line.expiry_date)],
          );
          newLineCount += 1;

          const lineRemaining = line.quantity - quantity;
          if (lineRemaining === 0) {
            await client.query(`delete from orders.sales_order_line where id = $1`, [line.id]);
          } else {
            await client.query(`update orders.sales_order_line set quantity = $2 where id = $1`, [
              line.id,
              lineRemaining,
            ]);
          }
        }
        await client.query(`update orders.sales_order set updated_at = now() where id = $1`, [source.id]);

        await ctx.events.publish(client, {
          name: "order.created",
          tenantId,
          payload: EventPayloads["order.created"].parse({
            orderId: newOrderId,
            reference: newReference,
            customerId: source.customer_id,
            warehouseId: source.warehouse_id,
            lineCount: newLineCount,
          }),
        });

        return { newOrderId, sourceOrderId: source.id, newReference };
      });

      const [sourceOrder, newOrder] = await Promise.all([
        loadOrderById(ctx, tenantId, result.sourceOrderId),
        loadOrderById(ctx, tenantId, result.newOrderId),
      ]);
      if (!sourceOrder || !newOrder) throw new AppError("INTERNAL", "split orders could not be loaded");

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "order.split",
        entity: "order",
        entityId: sourceOrder.id,
        data: {
          newOrderId: newOrder.id,
          newReference: newOrder.reference,
          lines: body.lines,
        },
      });
      await recordOrderRevision(ctx, tenantId, sourceOrder.id, principal.userId);

      return { sourceOrder, newOrder };
    },
  );

  app.post(
    "/api/v1/orders/merge",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const body = parseBody(MergeOrdersBody, request.body);
      const orderIds = [...new Set(body.orderIds)];
      if (orderIds.length !== body.orderIds.length) {
        throw new AppError("VALIDATION_FAILED", "orderIds must be unique");
      }

      const newOrderId = randomUUID();
      const newReference = formatReference(
        "ORD",
        new Date().getUTCFullYear(),
        await ctx.ports.reference.next(tenantId, "order"),
      );

      const result = await withTransaction(db, async (client) => {
        const { rows: orderRows } = await client.query<OrderRow>(
          `select * from orders.sales_order where tenant_id = $1 and id = any($2::uuid[]) for update`,
          [tenantId, orderIds],
        );
        if (orderRows.length !== orderIds.length) throw new AppError("NOT_FOUND", "one or more orders not found");

        const invalid = orderRows.find((order) => order.status !== "CREATED");
        if (invalid) throw new AppError("CONFLICT", `cannot merge order in status ${invalid.status}`);

        const customerId = orderRows[0]!.customer_id;
        const warehouseId = orderRows[0]!.warehouse_id;
        if (orderRows.some((order) => order.customer_id !== customerId)) {
          throw new AppError("UNPROCESSABLE", "cannot merge orders with different customers");
        }
        if (orderRows.some((order) => order.warehouse_id !== warehouseId)) {
          throw new AppError("UNPROCESSABLE", "cannot merge orders with different warehouses");
        }

        const { rows: lineRows } = await client.query<LineRow>(
          `select l.*
             from orders.sales_order_line l
             join orders.sales_order o on o.id = l.order_id
            where o.tenant_id = $1 and l.order_id = any($2::uuid[])
            order by l.item_name asc`,
          [tenantId, orderIds],
        );
        const aggregated = new Map<
          string,
          {
            itemId: string;
            itemName: string;
            quantity: number;
            batch: string | null;
            expiryDate: string | null;
          }
        >();
        for (const line of lineRows) {
          const expiryDate = dateOnly(line.expiry_date);
          const key = [line.item_id, line.item_name, line.batch ?? "", expiryDate ?? ""].join("|");
          const existing = aggregated.get(key);
          if (existing) {
            existing.quantity += line.quantity;
          } else {
            aggregated.set(key, {
              itemId: line.item_id,
              itemName: line.item_name,
              quantity: line.quantity,
              batch: line.batch,
              expiryDate,
            });
          }
        }
        if (aggregated.size === 0) throw new AppError("UNPROCESSABLE", "cannot merge orders without lines");

        const requestedDates = orderRows
          .map((order) => dateOnly(order.requested_date))
          .filter((value): value is string => value !== null);
        const requestedDate =
          requestedDates.length === 0
            ? null
            : requestedDates.reduce((earliest, current) => (current < earliest ? current : earliest));
        const remarks = [
          ...new Set(orderRows.map((order) => order.remark).filter((value): value is string => value !== null)),
        ];
        const remark = remarks.length === 1 ? remarks[0]! : null;

        await client.query(
          `insert into orders.sales_order
             (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date, remark)
           values ($1, $2, $3, $4, $5, 'CREATED', $6, $7)`,
          [newOrderId, tenantId, newReference, customerId, warehouseId, requestedDate, remark],
        );

        let lineCount = 0;
        for (const line of aggregated.values()) {
          await client.query(
            `insert into orders.sales_order_line
               (id, order_id, item_id, item_name, quantity, batch, expiry_date)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [randomUUID(), newOrderId, line.itemId, line.itemName, line.quantity, line.batch, line.expiryDate],
          );
          lineCount += 1;
        }

        await client.query(
          `update orders.sales_order
              set status = 'CANCELLED', updated_at = now()
            where tenant_id = $1 and id = any($2::uuid[])`,
          [tenantId, orderIds],
        );

        await ctx.events.publish(client, {
          name: "order.created",
          tenantId,
          payload: EventPayloads["order.created"].parse({
            orderId: newOrderId,
            reference: newReference,
            customerId,
            warehouseId,
            lineCount,
          }),
        });
        for (const order of orderRows) {
          await ctx.events.publish(client, {
            name: "order.cancelled",
            tenantId,
            payload: EventPayloads["order.cancelled"].parse({
              orderId: order.id,
              reference: order.reference,
              reason: `merged into ${newReference}`,
            }),
          });
        }

        return { newOrderId, newReference };
      });

      const order = await loadOrderById(ctx, tenantId, result.newOrderId);
      if (!order) throw new AppError("INTERNAL", "merged order could not be loaded");

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "order.merge",
        entity: "order",
        entityId: order.id,
        data: { sourceOrderIds: orderIds, newReference: order.reference },
      });
      for (const sourceOrderId of orderIds) {
        await recordOrderRevision(ctx, tenantId, sourceOrderId, principal.userId);
      }

      return { order, cancelledOrderIds: orderIds };
    },
  );

  app.get(
    "/api/v1/order-templates",
    { preHandler: [requirePermission("orders:read")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template
          where tenant_id = $1
          order by created_at desc, name asc`,
        [principal.tenantId],
      );
      return { items: rows.map(mapOrderTemplate) };
    },
  );

  app.get(
    "/api/v1/order-templates/due",
    { preHandler: [requirePermission("orders:read")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(DueTemplatesQuery, request.query);
      const asOf = query.asOf ?? formatDate(new Date());
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template
          where tenant_id = $1 and active and next_run_on <= $2::date
          order by next_run_on asc, name asc`,
        [principal.tenantId, asOf],
      );
      return { asOf, items: rows.map(mapOrderTemplate) };
    },
  );

  app.post(
    "/api/v1/order-templates",
    { preHandler: [requirePermission("orders:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const body = parseBody(CreateOrderTemplateBody, request.body);
      try {
        const { rows } = await db.query<OrderTemplateRow>(
          `insert into orders.order_template
             (id, tenant_id, name, customer_id, warehouse_id, cadence, next_run_on, payload, active)
           values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
           returning *`,
          [
            randomUUID(),
            principal.tenantId,
            body.name,
            body.payload.customerId,
            body.payload.warehouseId,
            body.cadence,
            body.nextRunOn,
            JSON.stringify(body.payload),
            body.active ?? true,
          ],
        );
        const template = rows[0]!;
        await auditTemplate(principal, "order_template.create", template.id, { name: template.name });
        reply.code(201);
        return mapOrderTemplate(template);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "template name already exists");
        throw error;
      }
    },
  );

  app.patch(
    "/api/v1/order-templates/:id",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const body = parseBody(UpdateOrderTemplateBody, request.body);
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template where tenant_id = $1 and id = $2`,
        [principal.tenantId, params.id],
      );
      const current = rows[0];
      if (!current) throw new AppError("NOT_FOUND", "template not found");

      const name = body.name ?? current.name;
      const cadence = body.cadence ?? current.cadence;
      const nextRunOn = body.nextRunOn ?? dateOnly(current.next_run_on)!;
      const active = body.active ?? current.active;
      const payload = body.payload ?? current.payload;
      const customerId = body.payload?.customerId ?? current.customer_id;
      const warehouseId = body.payload?.warehouseId ?? current.warehouse_id;

      try {
        const updated = await db.query<OrderTemplateRow>(
          `update orders.order_template
              set name = $3,
                  customer_id = $4,
                  warehouse_id = $5,
                  cadence = $6,
                  next_run_on = $7,
                  payload = $8::jsonb,
                  active = $9
            where tenant_id = $1 and id = $2
            returning *`,
          [
            principal.tenantId,
            current.id,
            name,
            customerId,
            warehouseId,
            cadence,
            nextRunOn,
            JSON.stringify(payload),
            active,
          ],
        );
        await auditTemplate(principal, "order_template.update", current.id, { fields: Object.keys(body) });
        return mapOrderTemplate(updated.rows[0]!);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "template name already exists");
        throw error;
      }
    },
  );

  app.delete(
    "/api/v1/order-templates/:id",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const { rows } = await db.query<{ id: string; name: string }>(
        `delete from orders.order_template
          where tenant_id = $1 and id = $2
          returning id, name`,
        [principal.tenantId, params.id],
      );
      const deleted = rows[0];
      if (!deleted) throw new AppError("NOT_FOUND", "template not found");
      await auditTemplate(principal, "order_template.delete", deleted.id, { name: deleted.name });
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/order-templates/:id/instantiate",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template where tenant_id = $1 and id = $2`,
        [principal.tenantId, params.id],
      );
      const template = rows[0];
      if (!template) throw new AppError("NOT_FOUND", "template not found");
      if (!template.active) throw new AppError("CONFLICT", "template is not active");

      const payload = CreateOrderInputSchema.safeParse(template.payload);
      if (!payload.success) {
        throw new AppError("VALIDATION_FAILED", "template payload is invalid", payload.error.issues);
      }

      const order = await createOrder(ctx, principal.tenantId, payload.data);
      const previousNextRunOn = dateOnly(template.next_run_on)!;
      const nextRunOn = addCadence(previousNextRunOn, template.cadence);
      const updated = await db.query<OrderTemplateRow>(
        `update orders.order_template
            set next_run_on = $3
          where tenant_id = $1 and id = $2
          returning *`,
        [principal.tenantId, template.id, nextRunOn],
      );
      await auditTemplate(principal, "order_template.instantiate", template.id, {
        orderId: order.id,
        previousNextRunOn,
        nextRunOn,
      });

      return { order, template: mapOrderTemplate(updated.rows[0]!) };
    },
  );

  app.get(
    "/api/v1/orders/:id/attachments",
    { preHandler: [requirePermission("orders:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      await ensureOrderExists(principal.tenantId, params.id);
      const { rows } = await db.query<OrderAttachmentRow>(
        `select * from orders.order_attachment
          where tenant_id = $1 and order_id = $2
          order by created_at desc`,
        [principal.tenantId, params.id],
      );
      return { items: rows.map(mapOrderAttachment) };
    },
  );

  app.post(
    "/api/v1/orders/:id/attachments",
    { preHandler: [requirePermission("orders:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const body = parseBody(CreateOrderAttachmentBody, request.body);
      await ensureOrderExists(principal.tenantId, params.id);

      const file = await ctx.ports.files.get(principal.tenantId, body.fileId);
      if (!file) throw new AppError("NOT_FOUND", "file not found");

      try {
        const { rows } = await db.query<OrderAttachmentRow>(
          `insert into orders.order_attachment (id, tenant_id, order_id, file_id, kind)
           values ($1, $2, $3, $4, $5)
           returning *`,
          [randomUUID(), principal.tenantId, params.id, body.fileId, body.kind ?? "OTHER"],
        );
        const attachment = rows[0]!;
        await auditAttachment(principal, "order_attachment.create", attachment.id, {
          orderId: attachment.order_id,
          fileId: attachment.file_id,
          kind: attachment.kind,
        });
        reply.code(201);
        return mapOrderAttachment(attachment);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "file is already attached to this order");
        throw error;
      }
    },
  );

  app.delete(
    "/api/v1/orders/:id/attachments/:attachmentId",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string; attachmentId: string };
      await ensureOrderExists(principal.tenantId, params.id);
      if (!z.string().uuid().safeParse(params.attachmentId).success) {
        throw new AppError("NOT_FOUND", "attachment not found");
      }

      const { rows } = await db.query<OrderAttachmentRow>(
        `delete from orders.order_attachment
          where tenant_id = $1 and order_id = $2 and id = $3
          returning *`,
        [principal.tenantId, params.id, params.attachmentId],
      );
      const deleted = rows[0];
      if (!deleted) throw new AppError("NOT_FOUND", "attachment not found");
      await auditAttachment(principal, "order_attachment.delete", deleted.id, {
        orderId: deleted.order_id,
        fileId: deleted.file_id,
        kind: deleted.kind,
      });
      return { ok: true };
    },
  );
}
