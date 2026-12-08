import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { ClaimListQuerySchema, CreateClaimInputSchema, ResolveClaimInputSchema } from "./schemas.ts";
import { requireUuidParam } from "./route-params.ts";

export function registerClaimRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.post("/api/v1/customer/claims", { preHandler: [requireAuth()] }, async (request, reply) => {
    const tenantId = tenantOf(request);
    const principal = principalOf(request);
    const customerId = requireCustomer(request);
    const input = parseBody(CreateClaimInputSchema, request.body);

    const claim = await service.createCustomerClaim(tenantId, customerId, principal.userId, input);
    await ctx.ports.audit.record({
      tenantId,
      actorUserId: principal.userId,
      action: "claim.create",
      entity: "tracking.claim",
      entityId: claim.id,
      data: {
        waybillNo: claim.waybillNo,
        claimType: claim.claimType,
        amount: claim.amount,
        currency: claim.currency,
      },
    });
    reply.code(201);
    return claim;
  });

  app.get("/api/v1/customer/claims", { preHandler: [requireAuth()] }, async (request) => {
    const tenantId = tenantOf(request);
    const customerId = requireCustomer(request);
    const items = await service.listCustomerClaims(tenantId, customerId);
    return { items };
  });

  app.get(
    "/api/v1/tracking/claims",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const query = parseQuery(ClaimListQuerySchema, request.query);
      const items = await service.listClaims(tenantOf(request), query);
      return { items };
    },
  );

  app.post(
    "/api/v1/tracking/claims/:id/resolve",
    { preHandler: [requirePermission("tracking:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = requireUuidParam(params.id, "claim not found");
      const input = parseBody(ResolveClaimInputSchema, request.body);

      const claim = await service.resolveClaim(tenantId, id, principal.userId, {
        status: input.status,
        note: input.note,
      });
      if (!claim) throw new AppError("NOT_FOUND", "claim not found");

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "claim.resolve",
        entity: "tracking.claim",
        entityId: claim.id,
        data: { status: claim.status, note: claim.reviewNote },
      });
      return claim;
    },
  );
}
