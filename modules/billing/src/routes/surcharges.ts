import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CustomerIdSchema, DateOnlySchema, MoneySchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { IndexRateService } from "../index-rate-service.ts";
import { SurchargeService } from "../surcharge-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const SurchargeRuleInput = z
  .object({
    customerId: CustomerIdSchema.nullable().optional(),
    originCity: z.string().max(120).nullable().optional(),
    destinationCity: z.string().max(120).nullable().optional(),
    kind: z.enum(["FIXED", "PERCENT"]).optional(),
    amount: MoneySchema.refine((value) => value.amount > 0, {
      message: "amount must be positive",
    }).optional(),
    percentBp: z.number().int().min(1).max(10000).optional(),
    indexName: z.string().trim().min(1).max(120).nullable().optional(),
    validFrom: DateOnlySchema.nullable().optional(),
    validTo: DateOnlySchema.nullable().optional(),
    note: z.string().trim().min(1).max(500),
  })
  .superRefine((value, ctx) => {
    const kind = value.kind ?? "FIXED";
    if (kind === "FIXED") {
      if (!value.amount) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "amount is required for FIXED rules",
        });
      }
      if (value.percentBp !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["percentBp"],
          message: "FIXED rules do not accept percentBp",
        });
      }
      if (value.indexName) {
        ctx.addIssue({
          code: "custom",
          path: ["indexName"],
          message: "FIXED rules do not accept indexName",
        });
      }
      return;
    }

    if (value.amount !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "PERCENT rules do not accept amount",
      });
    }
    if (value.indexName) {
      if (value.percentBp !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["percentBp"],
          message: "PERCENT rules use either percentBp or indexName, not both",
        });
      }
    } else if (value.percentBp === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["percentBp"],
        message: "PERCENT rules require percentBp or indexName",
      });
    }
  });

const IndexRateInput = z.object({
  name: z.string().trim().min(1).max(120),
  period: DateOnlySchema,
  percentBp: z.number().int().min(1).max(10000),
});

export function registerSurchargeRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const surcharges = new SurchargeService(ctx.db);
  const indexRates = new IndexRateService(ctx.db);

  app.get(
    "/api/v1/billing/index-rates",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await indexRates.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/index-rates",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(IndexRateInput, request.body);
      const rate = await indexRates.create(tenantOf(request), input);
      await recordAudit(ctx, request, "index_rate.create", "index_rate", rate.id, {
        name: rate.name,
        period: rate.period,
        percentBp: rate.percentBp,
      });
      reply.code(201);
      return rate;
    },
  );

  app.get(
    "/api/v1/billing/surcharge-rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await surcharges.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/surcharge-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(SurchargeRuleInput, request.body);
      const rule = await surcharges.create(tenantOf(request), input);
      await recordAudit(ctx, request, "surcharge_rule.create", "surcharge_rule", rule.id, {
        customerId: rule.customerId,
        kind: rule.kind,
        amount: rule.amount,
        percentBp: rule.percentBp,
        indexName: rule.indexName,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/billing/surcharge-rules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rule = await surcharges.archive(tenantOf(request), id);
      if (!rule) throw new AppError("NOT_FOUND", "surcharge rule not found");
      await recordAudit(ctx, request, "surcharge_rule.archive", "surcharge_rule", id, {
        active: false,
      });
      return rule;
    },
  );
}
