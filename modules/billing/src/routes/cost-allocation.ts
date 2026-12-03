import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { CostAllocationService } from "../cost-allocation-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const CostAllocationRuleInput = z.object({
  name: z.string().trim().min(1).max(120),
  basis: z.enum(["WEIGHT", "VOLUME", "PIECE"]),
});

const AllocationLine = z.object({
  id: z.string().trim().min(1).max(120),
  weightKg: z.number().finite().nonnegative(),
  volumeM3: z.number().finite().nonnegative(),
  pieces: z.number().int().nonnegative(),
});

const CostAllocationPreviewInput = z.object({
  ruleId: IdSchema,
  totalAmount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  rows: z
    .array(AllocationLine)
    .min(1)
    .max(1000)
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "row ids must be unique",
    ),
});

export function registerCostAllocationRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const costAllocation = new CostAllocationService(ctx.db);

  app.get(
    "/api/v1/billing/cost-allocation-rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await costAllocation.listRules(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/cost-allocation-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(CostAllocationRuleInput, request.body);
      const rule = await costAllocation.createRule(tenantOf(request), input);
      await recordAudit(ctx, request, "cost_allocation_rule.create", "cost_allocation_rule", rule.id, {
        name: rule.name,
        basis: rule.basis,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/billing/cost-allocation-rules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rule = await costAllocation.archiveRule(tenantOf(request), id);
      if (!rule) throw new AppError("NOT_FOUND", "cost allocation rule not found");
      await recordAudit(ctx, request, "cost_allocation_rule.archive", "cost_allocation_rule", id, {});
      return rule;
    },
  );

  app.post(
    "/api/v1/billing/cost-allocation/preview",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(CostAllocationPreviewInput, request.body);
      return costAllocation.preview(tenantOf(request), input);
    },
  );
}
