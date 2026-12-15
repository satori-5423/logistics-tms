import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "@logistics/contracts";
import {
  parseQuery,
  principalOf,
  requireAuth,
  requirePermission,
  withTransaction,
} from "@logistics/module-platform";
import { LineRow, OrderRow, RouteRuntime, iso, parseIdParam } from "./shared.ts";

export type BackorderStatus = "OPEN" | "CANCELLED" | "FULFILLED";

const ListBackordersQuery = z.object({
  status: z.enum(["OPEN", "CANCELLED", "FULFILLED"]).optional(),
});

interface BackorderRow {
  id: string;
  tenant_id: string;
  order_id: string;
  item_id: string;
  item_name: string;
  requested: number;
  available: number;
  shortfall: number;
  status: BackorderStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapBackorder(row: BackorderRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    itemId: row.item_id,
    itemName: row.item_name,
    requested: row.requested,
    available: row.available,
    shortfall: row.shortfall,
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function registerOrderBackorderRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db, loadVisibleOrder } = runtime;

  async function loadTenantOrder(tenantId: string, orderId: string): Promise<OrderRow> {
    const { rows } = await db.query<OrderRow>(
      `select * from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantId, orderId],
    );
    const order = rows[0];
    if (!order) throw new AppError("NOT_FOUND", "order not found");
    return order;
  }

  app.post(
    "/api/v1/orders/:id/backorder",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const params = request.params as { id: string };
      const orderId = parseIdParam(params.id, "order not found");
      const order = await loadTenantOrder(tenantId, orderId);
      if (order.status !== "CREATED") {
        throw new AppError("CONFLICT", `cannot create backorder for order in status ${order.status}`);
      }

      const { rows: lineRows } = await db.query<LineRow>(
        `select * from orders.sales_order_line
          where order_id = $1
          order by item_name asc, id asc`,
        [order.id],
      );
      const itemNames = new Map<string, string>();
      const quantities = new Map<string, number>();
      for (const line of lineRows) {
        if (!itemNames.has(line.item_id)) itemNames.set(line.item_id, line.item_name);
        quantities.set(line.item_id, (quantities.get(line.item_id) ?? 0) + line.quantity);
      }
      const lines = [...quantities.entries()].map(([itemId, quantity]) => ({ itemId, quantity }));

      const check = await ctx.ports.stock.checkAvailability(tenantId, order.warehouse_id, lines);
      const shortages = check.shortages.filter((shortage) => shortage.requested > shortage.available);
      if (check.ok || shortages.length === 0) {
        throw new AppError("CONFLICT", "no backorder shortage");
      }

      const result = await withTransaction(db, async (client) => {
        const locked = await client.query<{ status: string }>(
          `select status from orders.sales_order
            where tenant_id = $1 and id = $2
            for update`,
          [tenantId, order.id],
        );
        const current = locked.rows[0];
        if (!current) throw new AppError("NOT_FOUND", "order not found");
        if (current.status !== "CREATED") {
          throw new AppError("CONFLICT", `cannot create backorder for order in status ${current.status}`);
        }

        const shortageItemIds = [...new Set(shortages.map((shortage) => shortage.itemId))];
        await client.query(
          `delete from orders.backorder
            where tenant_id = $1
              and order_id = $2
              and status = 'OPEN'
              and not (item_id = any($3::uuid[]))`,
          [tenantId, order.id, shortageItemIds],
        );

        for (const shortage of shortages) {
          const itemName = itemNames.get(shortage.itemId) ?? shortage.itemId;
          const shortfall = shortage.requested - shortage.available;
          await client.query<BackorderRow>(
            `insert into orders.backorder
               (id, tenant_id, order_id, item_id, item_name, requested, available, shortfall, status)
             values ($1, $2, $3, $4, $5, $6, $7, $8, 'OPEN')
             on conflict (tenant_id, order_id, item_id) where status = 'OPEN'
             do update set
               item_name = excluded.item_name,
               requested = excluded.requested,
               available = excluded.available,
               shortfall = excluded.shortfall,
               updated_at = now()`,
            [
              randomUUID(),
              tenantId,
              order.id,
              shortage.itemId,
              itemName,
              shortage.requested,
              shortage.available,
              shortfall,
            ],
          );
        }

        const { rows: saved } = await client.query<BackorderRow>(
          `select * from orders.backorder
            where tenant_id = $1 and order_id = $2 and status = 'OPEN'
            order by item_name asc, id asc`,
          [tenantId, order.id],
        );
        return {
          items: saved,
          shortfallTotal: saved.reduce((total, row) => total + row.shortfall, 0),
        };
      });

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "order.backorder.create",
        entity: "order",
        entityId: order.id,
        data: {
          orderId: order.id,
          itemCount: result.items.length,
          shortfallTotal: result.shortfallTotal,
        },
      });

      return { items: result.items.map(mapBackorder) };
    },
  );

  app.get("/api/v1/orders/:id/backorders", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const order = await loadVisibleOrder(principal, params.id);
    const query = parseQuery(ListBackordersQuery, request.query);
    const status = query.status ?? "";
    const { rows } = await db.query<BackorderRow>(
      `select * from orders.backorder
        where tenant_id = $1 and order_id = $2 and ($3 = '' or status = $3)
        order by item_name asc, id asc`,
      [principal.tenantId, order.id, status],
    );
    return { items: rows.map(mapBackorder) };
  });

  app.post(
    "/api/v1/orders/:id/backorders/:backorderId/cancel",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string; backorderId: string };
      const orderId = parseIdParam(params.id, "order not found");
      const backorderId = parseIdParam(params.backorderId, "backorder not found");
      const order = await loadTenantOrder(principal.tenantId, orderId);
      const { rows } = await db.query<BackorderRow>(
        `select * from orders.backorder
          where tenant_id = $1 and order_id = $2 and id = $3`,
        [principal.tenantId, order.id, backorderId],
      );
      const current = rows[0];
      if (!current) throw new AppError("NOT_FOUND", "backorder not found");
      if (current.status !== "OPEN") {
        throw new AppError("CONFLICT", `cannot cancel backorder in status ${current.status}`);
      }

      const updatedResult = await db.query<BackorderRow>(
        `update orders.backorder
            set status = 'CANCELLED', updated_at = now()
          where tenant_id = $1 and order_id = $2 and id = $3 and status = 'OPEN'
          returning *`,
        [principal.tenantId, order.id, backorderId],
      );
      const updated = updatedResult.rows[0];
      if (!updated) throw new AppError("CONFLICT", "backorder was modified concurrently");

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "order.backorder.cancel",
        entity: "order",
        entityId: order.id,
        data: {
          orderId: order.id,
          backorderId: updated.id,
          itemId: updated.item_id,
        },
      });

      return mapBackorder(updated);
    },
  );
}
