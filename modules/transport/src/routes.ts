import type { FastifyInstance } from "fastify";
import type { ModuleContext, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CarrierScorecardQuerySchema, CarrierScorecardService } from "./carrier-scorecard.ts";
import type { CarrierPolicy, CarrierPolicyInput } from "./carrier-selection.ts";
import { CarrierPolicyInputSchema } from "./carrier-selection.ts";
import type { WaybillService } from "./waybill-service.ts";

interface CarrierPolicyResponse {
  strategy: CarrierPolicy["strategy"] | null;
  preferredCarrierId: string | null;
  preferredCarrierName: string | null;
}

function toResponse(policy: CarrierPolicy | null): CarrierPolicyResponse {
  if (!policy) return { strategy: null, preferredCarrierId: null, preferredCarrierName: null };
  return {
    strategy: policy.strategy,
    preferredCarrierId: policy.preferredCarrierId,
    preferredCarrierName: policy.preferredCarrierName,
  };
}

export function registerTransportRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.transport as WaybillService;
  const scorecards = new CarrierScorecardService(ctx.db, ctx.ports.tracking, ctx.ports.mdm);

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

  app.get(
    "/api/v1/transport/carrier-policy",
    { preHandler: [requirePermission("transport:read")] },
    async (request): Promise<CarrierPolicyResponse> => toResponse(await service.getPolicy(tenantOf(request))),
  );

  app.put(
    "/api/v1/transport/carrier-policy",
    { preHandler: [requirePermission("transport:write")] },
    async (request): Promise<CarrierPolicyResponse> => {
      const input: CarrierPolicyInput = parseBody(CarrierPolicyInputSchema, request.body);
      return toResponse(await service.setPolicy(tenantOf(request), input));
    },
  );

  app.get(
    "/api/v1/carriers/:id/scorecard",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const query = parseQuery(CarrierScorecardQuerySchema, request.query);
      return scorecards.get(tenantOf(request), params.id, {
        from: query.from ?? null,
        to: query.to ?? null,
      });
    },
  );
}

export type { Waybill };
