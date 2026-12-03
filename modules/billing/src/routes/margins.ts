import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { MarginQuerySchema } from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { MarginService } from "../margin-service.ts";
import { recordAudit } from "./shared.ts";

export function registerMarginRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const margin = new MarginService(ctx.db);

  app.get(
    "/api/v1/margins",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(MarginQuerySchema, request.query);
      return margin.report(tenantOf(request), query);
    },
  );

  app.post(
    "/api/v1/margins/rebuild",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const rebuilt = await margin.rebuild(tenantOf(request));
      await recordAudit(ctx, request, "margin.rebuild", "margin", tenantOf(request), { rebuilt });
      return { rebuilt };
    },
  );
}
