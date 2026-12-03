import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { AllocationPolicyQuerySchema, AllocationPolicyService, PutAllocationPolicyInputSchema } from "../allocation-policy-settings.ts";

export function registerAllocationPolicyRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const allocationPolicies = new AllocationPolicyService(ctx.db);

  app.get(
    "/api/v1/inbound/allocation-policy",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(AllocationPolicyQuerySchema, request.query);
      return allocationPolicies.resolve(tenantId, query.warehouseId);
    },
  );

  app.put(
    "/api/v1/inbound/allocation-policy",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const input = parseBody(PutAllocationPolicyInputSchema, request.body);
      if (input.warehouseId) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      }
      const policy = await allocationPolicies.set(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "allocation_policy.set",
        entity: "allocation_policy",
        ...(policy.warehouseId ? { entityId: policy.warehouseId } : {}),
        data: { warehouseId: policy.warehouseId, strategy: policy.strategy },
      });
      return policy;
    },
  );
}
