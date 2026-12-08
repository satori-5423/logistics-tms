import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import {
  AppError,
  CreateRateCardInputSchema,
  CreateRateRuleInputSchema,
  IdSchema,
  QuoteFreightInputSchema,
  UpdateRateCardInputSchema,
  UpdateRateRuleInputSchema,
} from "@logistics/contracts";
import {
  parseBody,
  principalOf,
  requireAuth,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import type { BillingService } from "./billing-service.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";

const IdParams = z.object({ id: IdSchema });

function parseId(params: unknown): string {
  const result = IdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.id;
}

async function recordAudit(
  ctx: ModuleContext,
  request: FastifyRequest,
  action: string,
  entity: string,
  entityId: string,
  data: unknown,
): Promise<void> {
  const principal = principalOf(request);
  await ctx.ports.audit.record({
    tenantId: principal.tenantId,
    actorUserId: principal.userId,
    action,
    entity,
    entityId,
    data,
  });
}

export function registerBillingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const rates = new RateService(new RateRepository(ctx.db));

  app.get("/api/v1/charges", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const service = ctx.ports.billing as BillingService;

    if (principal.customerId) {
      const items = await service.listForCustomer(principal.tenantId, principal.customerId);
      return { items };
    }

    if (!principal.permissions.includes("billing:read")) {
      throw new AppError("FORBIDDEN", "missing permission: billing:read");
    }
    const items = await service.list(principal.tenantId);
    return { items };
  });

  app.get(
    "/api/v1/rate-cards",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await rates.listCards(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/rate-cards",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateRateCardInputSchema, request.body);
      const card = await rates.createCard(tenantId, input);
      await recordAudit(ctx, request, "rate_card.create", "rate_card", card.id, {
        fields: Object.keys(input),
      });
      reply.code(201);
      return card;
    },
  );

  app.patch(
    "/api/v1/rate-cards/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateRateCardInputSchema, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const card = await rates.updateCard(tenantId, id, input);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.update", "rate_card", id, {
        fields: Object.keys(input),
      });
      return card;
    },
  );

  app.get(
    "/api/v1/rate-cards/:id/rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const card = await rates.getCard(tenantId, id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      const items = await rates.listRules(tenantId, id);
      return { items };
    },
  );

  app.post(
    "/api/v1/rate-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateRateRuleInputSchema, request.body);
      const rule = await rates.createRule(tenantId, input);
      await recordAudit(ctx, request, "rate_rule.create", "rate_rule", rule.id, {
        rateCardId: rule.rateCardId,
        basis: rule.basis,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/rate-rules/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateRateRuleInputSchema, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const rule = await rates.updateRule(tenantId, id, input);
      if (!rule) throw new AppError("NOT_FOUND", "rate rule not found");
      await recordAudit(ctx, request, "rate_rule.update", "rate_rule", id, {
        fields: Object.keys(input),
      });
      return rule;
    },
  );

  app.post(
    "/api/v1/charges/quote",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(QuoteFreightInputSchema, request.body);
      const quote = await rates.quote(
        tenantOf(request),
        input,
        ctx.clock.now().toISOString().slice(0, 10),
      );
      if (!quote) throw new AppError("UNPROCESSABLE", "no matching rate rule");
      return quote;
    },
  );
}
