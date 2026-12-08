import type { FastifyInstance } from "fastify";
import type { ModuleContext, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { requirePermission, tenantOf } from "@logistics/module-platform";
import type { WaybillService } from "./waybill-service.ts";

export function registerTransportRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.transport as WaybillService;

  app.get("/api/v1/waybills", { preHandler: [requirePermission("transport:read")] }, async (request) => {
    const items = await service.list(tenantOf(request));
    return { items };
  });

  app.get(
    "/api/v1/waybills/:waybillNo",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const waybill = await ctx.ports.transport.getByWaybillNo(tenantOf(request), params.waybillNo);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
      return waybill;
    },
  );
}

export type { Waybill };
