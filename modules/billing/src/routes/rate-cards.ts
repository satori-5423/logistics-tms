import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateRateCardInputSchema, CreateRateRuleInputSchema, UpdateRateCardInputSchema, UpdateRateRuleInputSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { RateRepository } from "../rate-repository.ts";
import { RateService } from "../rate-service.ts";
import { parseId, recordAudit } from "./shared.ts";

export function registerRateCardRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const rates = new RateService(new RateRepository(ctx.db));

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

  app.post(
    "/api/v1/rate-cards/:id/versions",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const id = parseId(request.params);
      const card = await rates.createVersion(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.version", "rate_card", card.id, {
        sourceId: id,
      });
      reply.code(201);
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/submit",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.submitCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.submit", "rate_card", id, {
        status: "PENDING_APPROVAL",
      });
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/approve",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.approveCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.approve", "rate_card", id, {
        status: "APPROVED",
      });
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/activate",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.activateCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.activate", "rate_card", id, {
        status: "ACTIVE",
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
}
