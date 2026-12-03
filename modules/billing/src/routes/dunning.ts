import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { DunningService } from "../dunning-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const DunningActionSchema = z.enum(["NOTE", "EMAIL", "CALL"]);

const DunningPolicyInput = z.object({
  name: z.string().trim().min(1).max(120),
  daysOverdue: z.number().int().nonnegative(),
  action: DunningActionSchema,
});

const DunningPolicyUpdate = DunningPolicyInput.partial().extend({
  active: z.boolean().optional(),
});

const DunningDueQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

export function registerDunningRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const dunning = new DunningService(ctx.db);

  app.get(
    "/api/v1/billing/dunning-policies",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await dunning.listPolicies(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/dunning-policies",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(DunningPolicyInput, request.body);
      const policy = await dunning.createPolicy(tenantOf(request), input);
      await recordAudit(ctx, request, "dunning_policy.create", "dunning_policy", policy.id, {
        name: policy.name,
        daysOverdue: policy.daysOverdue,
        action: policy.action,
      });
      reply.code(201);
      return policy;
    },
  );

  app.patch(
    "/api/v1/billing/dunning-policies/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(DunningPolicyUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const policy = await dunning.updatePolicy(tenantOf(request), id, input);
      if (!policy) throw new AppError("NOT_FOUND", "dunning policy not found");
      await recordAudit(ctx, request, "dunning_policy.update", "dunning_policy", id, {
        fields: Object.keys(input),
      });
      return policy;
    },
  );

  app.patch(
    "/api/v1/billing/dunning-policies/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const policy = await dunning.archivePolicy(tenantOf(request), id);
      if (!policy) throw new AppError("NOT_FOUND", "dunning policy not found");
      await recordAudit(ctx, request, "dunning_policy.archive", "dunning_policy", id, {});
      return policy;
    },
  );

  app.get(
    "/api/v1/billing/dunning/due",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(DunningDueQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return dunning.due(tenantOf(request), asOf);
    },
  );
}
