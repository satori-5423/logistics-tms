import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateCarrierCostInputSchema, CustomerIdSchema, DateOnlySchema, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import { CarrierSettlementService } from "../carrier-settlement-service.ts";
import { CarrierCostService } from "../margin-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const CarrierCostQuery = z.object({
  periodStart: DateOnlySchema.optional(),
  periodEnd: DateOnlySchema.optional(),
  customerId: CustomerIdSchema.optional(),
  waybillNo: z.string().max(64).optional(),
});

const SettlementStatusSchema = z.enum(["PENDING", "APPROVED", "PAID", "DISPUTED"]);

const SettlementListQuery = z.object({
  status: SettlementStatusSchema.optional(),
  carrierId: IdSchema.optional(),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const SettlementUpdateInput = z.object({
  status: SettlementStatusSchema,
  paymentReference: z.string().trim().max(200).nullable().optional(),
});

export function registerCarrierCostRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const carrierCosts = new CarrierCostService(ctx.db);
  const settlements = new CarrierSettlementService(ctx.db);

  app.post(
    "/api/v1/carrier-costs",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(CreateCarrierCostInputSchema, request.body);
      const cost = await carrierCosts.create(tenantOf(request), input);
      await recordAudit(ctx, request, "carrier_cost.create", "carrier_cost", cost.id, {
        orderId: cost.orderId,
        amount: cost.amount,
      });
      reply.code(201);
      return cost;
    },
  );

  app.get(
    "/api/v1/carrier-costs",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(CarrierCostQuery, request.query);
      const items = await carrierCosts.list(tenantOf(request), query);
      return { items };
    },
  );

  app.get(
    "/api/v1/carrier-costs/settlements",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(SettlementListQuery, request.query);
      const items = await settlements.list(tenantOf(request), query);
      return { items };
    },
  );

  app.patch(
    "/api/v1/carrier-costs/:id/settlement",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const input = parseBody(SettlementUpdateInput, request.body);
      const settlement = await settlements.update(
        principal.tenantId,
        id,
        principal.userId,
        input,
      );
      if (!settlement) throw new AppError("NOT_FOUND", "carrier cost not found");
      await recordAudit(ctx, request, "carrier_cost.settlement.update", "carrier_cost", id, {
        status: settlement.status,
        paymentReference: settlement.paymentReference,
      });
      return settlement;
    },
  );
}
