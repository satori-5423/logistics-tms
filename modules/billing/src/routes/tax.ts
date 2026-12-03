import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema, IdSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { TaxService } from "../tax-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const TaxRateInput = z.object({
  name: z.string().trim().min(1).max(120),
  country: z.string().trim().max(60).nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  rateBp: z.number().int().min(0).max(10000),
  inclusive: z.boolean(),
  effectiveFrom: DateOnlySchema,
  effectiveTo: DateOnlySchema.nullable().optional(),
});

const TaxRateUpdate = TaxRateInput.partial().extend({
  active: z.boolean().optional(),
});

const TaxPreviewInput = z.object({
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  taxRateId: IdSchema.optional(),
  country: z.string().trim().min(1).max(60).optional(),
  region: z.string().trim().min(1).max(120).optional(),
  asOf: DateOnlySchema.optional(),
});

export function registerTaxRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const taxes = new TaxService(ctx.db);

  app.get(
    "/api/v1/billing/tax-rates",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await taxes.listRates(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/tax-rates",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(TaxRateInput, request.body);
      const rate = await taxes.createRate(tenantOf(request), input);
      await recordAudit(ctx, request, "tax_rate.create", "tax_rate", rate.id, {
        name: rate.name,
        rateBp: rate.rateBp,
        inclusive: rate.inclusive,
      });
      reply.code(201);
      return rate;
    },
  );

  app.patch(
    "/api/v1/billing/tax-rates/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(TaxRateUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const rate = await taxes.updateRate(tenantOf(request), id, input);
      if (!rate) throw new AppError("NOT_FOUND", "tax rate not found");
      await recordAudit(ctx, request, "tax_rate.update", "tax_rate", id, {
        fields: Object.keys(input),
      });
      return rate;
    },
  );

  app.patch(
    "/api/v1/billing/tax-rates/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rate = await taxes.archiveRate(tenantOf(request), id);
      if (!rate) throw new AppError("NOT_FOUND", "tax rate not found");
      await recordAudit(ctx, request, "tax_rate.archive", "tax_rate", id, {});
      return rate;
    },
  );

  app.post(
    "/api/v1/billing/tax/preview",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(TaxPreviewInput, request.body);
      const asOf = input.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return taxes.preview(tenantOf(request), { ...input, asOf });
    },
  );
}
