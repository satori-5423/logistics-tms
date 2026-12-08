import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Principal } from "@logistics/contracts";
import { AppError, CreateOrderInputSchema, DateOnlySchema } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requirePermission,
} from "@logistics/module-platform";
import { createOrder, dateOnly, isUniqueViolation, iso, parseIdParam, type RouteRuntime } from "./shared.ts";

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

export function registerOrderTemplateRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db } = runtime;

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
      const templateId = parseIdParam(params.id, "template not found");
      const body = parseBody(UpdateOrderTemplateBody, request.body);
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template where tenant_id = $1 and id = $2`,
        [principal.tenantId, templateId],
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
      const templateId = parseIdParam(params.id, "template not found");
      const { rows } = await db.query<{ id: string; name: string }>(
        `delete from orders.order_template
          where tenant_id = $1 and id = $2
          returning id, name`,
        [principal.tenantId, templateId],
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
      const templateId = parseIdParam(params.id, "template not found");
      const { rows } = await db.query<OrderTemplateRow>(
        `select * from orders.order_template where tenant_id = $1 and id = $2`,
        [principal.tenantId, templateId],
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
}
