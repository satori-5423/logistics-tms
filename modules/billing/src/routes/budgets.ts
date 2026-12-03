import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { BudgetService } from "../budget-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const BudgetInput = z.object({
  periodFrom: DateOnlySchema,
  periodTo: DateOnlySchema,
  currency: z.string().length(3),
  amount: z.number().int().nonnegative(),
  note: z.string().max(2000).nullable().optional(),
});

const BudgetUpdate = BudgetInput.partial();

const BudgetVarianceQuery = z.object({
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
});

export function registerBudgetRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const budgets = new BudgetService(ctx.db);

  app.get(
    "/api/v1/billing/budget-vs-actual",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(BudgetVarianceQuery, request.query);
      return budgets.variance(tenantOf(request), query.from ?? null, query.to ?? null);
    },
  );

  app.get(
    "/api/v1/billing/budgets",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await budgets.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/budgets",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(BudgetInput, request.body);
      const budget = await budgets.create(tenantOf(request), input);
      await recordAudit(ctx, request, "budget.create", "budget", budget.id, {
        periodFrom: budget.periodFrom,
        periodTo: budget.periodTo,
        currency: budget.currency,
      });
      reply.code(201);
      return budget;
    },
  );

  app.patch(
    "/api/v1/billing/budgets/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(BudgetUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const budget = await budgets.update(tenantOf(request), id, input);
      if (!budget) throw new AppError("NOT_FOUND", "budget not found");
      await recordAudit(ctx, request, "budget.update", "budget", id, {
        fields: Object.keys(input),
      });
      return budget;
    },
  );

  app.delete(
    "/api/v1/billing/budgets/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const deleted = await budgets.delete(tenantOf(request), id);
      if (!deleted) throw new AppError("NOT_FOUND", "budget not found");
      await recordAudit(ctx, request, "budget.delete", "budget", id, {});
      return { ok: true };
    },
  );
}
