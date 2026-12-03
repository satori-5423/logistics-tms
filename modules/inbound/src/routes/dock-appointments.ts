import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requireAuth, requireCustomer, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateDockAppointmentInputSchema, DockAppointmentService, ListDockAppointmentsQuerySchema } from "../dock-appointments.ts";

export function registerDockAppointmentRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const dockAppointments = new DockAppointmentService(ctx.db);

  app.get(
    "/api/v1/inbound/dock-appointments",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListDockAppointmentsQuerySchema, request.query);
      const items = await dockAppointments.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/dock-appointments",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateDockAppointmentInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const appointment = await dockAppointments.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.create",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: {
          warehouseId: appointment.warehouseId,
          dockCode: appointment.dockCode,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
        },
      });
      reply.code(201);
      return appointment;
    },
  );

  app.patch(
    "/api/v1/inbound/dock-appointments/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const appointment = await dockAppointments.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.cancel",
        entity: "dock_appointment",
        entityId: appointment.id,
      });
      return appointment;
    },
  );

  app.get(
    "/api/v1/customer/appointments",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const query = parseQuery(ListDockAppointmentsQuerySchema, request.query);
      const items = await dockAppointments.list(tenantId, { ...query, customerId });
      return { items };
    },
  );

  app.post(
    "/api/v1/customer/appointments",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CreateDockAppointmentInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.waybillNo) {
        const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, input.waybillNo);
        if (!waybill || waybill.customerId !== customerId) {
          throw new AppError("NOT_FOUND", "waybill not found");
        }
      }
      const appointment = await dockAppointments.create(tenantId, { ...input, customerId });
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.customer_create",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: {
          customerId,
          warehouseId: appointment.warehouseId,
          dockCode: appointment.dockCode,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
        },
      });
      reply.code(201);
      return appointment;
    },
  );

  app.patch(
    "/api/v1/customer/appointments/:id/cancel",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const appointment = await dockAppointments.cancelForCustomer(tenantId, customerId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.customer_cancel",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: { customerId },
      });
      return appointment;
    },
  );
}
