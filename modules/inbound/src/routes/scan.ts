import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { ScanQuerySchema, ScanService } from "../scan.ts";

export function registerScanRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const scan = new ScanService(ctx.db, ctx.ports.mdm);

  app.get(
    "/api/v1/inbound/scan",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ScanQuerySchema, request.query);
      if (query.warehouseId) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, query.warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      }
      return scan.scan(tenantId, query);
    },
  );
}
