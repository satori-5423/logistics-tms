import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateOrderInputSchema, OrderIdSchema, QuoteFreightInputSchema } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth, requirePermission, tenantOf } from "@logistics/module-platform";
import type { BillingService } from "../billing-service.ts";
import { ChargePreviewService } from "../charge-preview-service.ts";
import { RateRepository } from "../rate-repository.ts";
import { RateService } from "../rate-service.ts";

const PreviewInput = z.union([
  z.object({ orderId: OrderIdSchema }),
  CreateOrderInputSchema,
]);

export function registerChargeRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const rates = new RateService(new RateRepository(ctx.db));
  const previews = new ChargePreviewService(
    rates,
    ctx.ports.orders,
    ctx.ports.transport,
    ctx.ports.outbound,
    ctx.ports.mdm,
    ctx.clock,
  );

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

  app.post(
    "/api/v1/charges/preview",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const body = parseBody(PreviewInput, request.body);
      if ("orderId" in body) {
        return previews.previewByOrder(tenantId, body.orderId);
      }
      return previews.previewDraft(tenantId, body);
    },
  );
}
