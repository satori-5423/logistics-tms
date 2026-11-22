import { randomUUID } from "node:crypto";
import type { ModuleContext, Order, OrderLine } from "@logistics/contracts";

interface RevisionOrderRow {
  id: string;
  reference: string;
  customer_id: string;
  warehouse_id: string;
  status: Order["status"];
  priority: number;
  requested_date: Date | string | null;
  remark: string | null;
  approval_note: string | null;
  waybill_no: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RevisionLineRow {
  id: string;
  order_id: string;
  item_id: string;
  item_name: string;
  quantity: number;
  batch: string | null;
  expiry_date: Date | string | null;
}

export interface RevisionRow {
  id: string;
  order_id: string;
  revision: number;
  snapshot: unknown;
  actor_user_id: string | null;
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

function mapLine(row: RevisionLineRow): OrderLine {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    quantity: row.quantity,
    batch: row.batch,
    expiryDate: dateOnly(row.expiry_date),
  };
}

async function orderSnapshot(
  ctx: ModuleContext,
  tenantId: string,
  orderId: string,
): Promise<Record<string, unknown> | null> {
  const { rows } = await ctx.db.query<RevisionOrderRow>(
    `select * from orders.sales_order where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  );
  const row = rows[0];
  if (!row) return null;

  const { rows: lineRows } = await ctx.db.query<RevisionLineRow>(
    `select l.*
       from orders.sales_order_line l
       join orders.sales_order o on o.id = l.order_id
      where o.tenant_id = $1 and l.order_id = $2
      order by l.item_name asc`,
    [tenantId, orderId],
  );

  return {
    id: row.id,
    reference: row.reference,
    customerId: row.customer_id,
    warehouseId: row.warehouse_id,
    status: row.status,
    priority: row.priority ?? 0,
    requestedDate: dateOnly(row.requested_date),
    remark: row.remark,
    approvalNote: row.approval_note ?? null,
    waybillNo: row.waybill_no,
    lineCount: lineRows.length,
    lines: lineRows.map(mapLine),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function recordOrderRevision(
  ctx: ModuleContext,
  tenantId: string,
  orderId: string,
  actorUserId?: string,
): Promise<void> {
  const snapshot = await orderSnapshot(ctx, tenantId, orderId);
  if (!snapshot) return;

  await ctx.db.query(
    `insert into orders.order_revision
       (id, tenant_id, order_id, revision, snapshot, actor_user_id)
     values (
       $1,
       $2,
       $3,
       (select coalesce(max(revision), 0) + 1 from orders.order_revision where tenant_id = $2 and order_id = $3),
       $4::jsonb,
       $5
     )`,
    [randomUUID(), tenantId, orderId, JSON.stringify(snapshot), actorUserId ?? null],
  );
}

export function mapRevision(row: RevisionRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    revision: row.revision,
    snapshot: row.snapshot,
    actorUserId: row.actor_user_id,
    createdAt: iso(row.created_at),
  };
}
