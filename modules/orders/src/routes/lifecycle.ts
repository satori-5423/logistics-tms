import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, EventPayloads, formatReference } from "@logistics/contracts";
import {
  parseBody,
  principalOf,
  requirePermission,
  withTransaction,
} from "@logistics/module-platform";
import { recordOrderRevision } from "../revisions.ts";
import { LineRow, OrderRow, RouteRuntime, dateOnly, loadOrderById, parseIdParam } from "./shared.ts";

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

export function registerOrderLifecycleRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db, hydrate } = runtime;

  app.post(
    "/api/v1/orders/:id/ship",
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
      if (order.status !== "ALLOCATED") {
        throw new AppError("CONFLICT", `cannot ship order in status ${order.status}`);
      }

      const [{ rows: lineRows }, warehouse, customer, carrier] = await Promise.all([
        db.query<{ item_id: string }>(
          `select distinct item_id from orders.sales_order_line where order_id = $1`,
          [order.id],
        ),
        ctx.ports.mdm.getWarehouse(tenantId, order.warehouse_id),
        ctx.ports.mdm.getCustomer(tenantId, order.customer_id),
        ctx.ports.mdm.getDefaultCarrier(tenantId),
      ]);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      if (!carrier) throw new AppError("UNPROCESSABLE", "no active carrier configured");

      const items = await Promise.all(
        lineRows.map((line) => ctx.ports.mdm.getItem(tenantId, line.item_id)),
      );
      const dangerousGoods = items.some((item) => item?.dangerousGoods === true);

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
          dangerousGoods,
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
      const orderId = parseIdParam(params.id, "order not found");
      const { rows } = await db.query<OrderRow>(
        `select * from orders.sales_order where tenant_id = $1 and id = $2`,
        [tenantId, orderId],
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
      const orderId = parseIdParam(params.id, "order not found");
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
          [tenantId, orderId],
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
}
