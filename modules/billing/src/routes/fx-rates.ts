import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { DateOnlySchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { FxRateService, isValidDateOnly } from "../fx-rate-service.ts";
import { recordAudit } from "./shared.ts";

const ValidDateOnly = DateOnlySchema.refine(isValidDateOnly, "invalid date");

const CurrencySchema = z
  .string()
  .trim()
  .length(3)
  .regex(/^[A-Za-z]{3}$/, "currency must be 3 letters")
  .transform((value) => value.toUpperCase());

const FxRateListQuery = z.object({
  base: CurrencySchema.optional(),
  quote: CurrencySchema.optional(),
  from: ValidDateOnly.optional(),
  to: ValidDateOnly.optional(),
});

const FxRateUpsertInput = z.object({
  baseCurrency: CurrencySchema,
  quoteCurrency: CurrencySchema,
  rate: z.number().finite().positive(),
  effectiveDate: ValidDateOnly,
});

const FxConvertQuery = z.object({
  from: CurrencySchema,
  to: CurrencySchema,
  amount: z
    .string()
    .trim()
    .regex(/^-?\d+$/, "amount must be an integer")
    .transform((value) => Number(value))
    .refine((value) => Number.isSafeInteger(value), "amount must be a safe integer"),
  asOf: ValidDateOnly.optional(),
});

export function registerFxRateRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const fxRates = new FxRateService(ctx.db);

  app.get(
    "/api/v1/billing/fx-rates",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(FxRateListQuery, request.query);
      const items = await fxRates.list(tenantOf(request), query);
      return { items };
    },
  );

  app.put(
    "/api/v1/billing/fx-rates",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const input = parseBody(FxRateUpsertInput, request.body);
      const fxRate = await fxRates.upsert(tenantOf(request), input);
      await recordAudit(ctx, request, "fx_rate.upsert", "fx_rate", fxRate.id, {
        baseCurrency: fxRate.baseCurrency,
        quoteCurrency: fxRate.quoteCurrency,
        rate: fxRate.rate,
        effectiveDate: fxRate.effectiveDate,
      });
      return fxRate;
    },
  );

  app.get(
    "/api/v1/billing/fx-rates/convert",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(FxConvertQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return fxRates.convert(tenantOf(request), { ...query, asOf });
    },
  );
}
