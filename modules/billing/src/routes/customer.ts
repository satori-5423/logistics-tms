import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateOrderInputSchema } from "@logistics/contracts";
import { parseBody, requireAuth, requireCustomer, tenantOf } from "@logistics/module-platform";
import { ChargePreviewService } from "../charge-preview-service.ts";
import { quotePdf } from "../quote-pdf.ts";
import { RateRepository } from "../rate-repository.ts";
import { RateService } from "../rate-service.ts";

const CustomerOrderPreviewInput = CreateOrderInputSchema.omit({ customerId: true });

export function registerCustomerRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const rates = new RateService(new RateRepository(ctx.db));
  const previews = new ChargePreviewService(
    rates,
    ctx.ports.orders,
    ctx.ports.transport,
    ctx.ports.outbound,
    ctx.ports.mdm,
    ctx.clock,
  );

  app.post(
    "/api/v1/customer/orders/preview",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CustomerOrderPreviewInput, request.body);
      return previews.previewDraft(tenantId, { ...input, customerId });
    },
  );

  app.post(
    "/api/v1/customer/quotes/pdf",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CustomerOrderPreviewInput, request.body);
      const quote = await previews.previewDraft(tenantId, { ...input, customerId });
      const customer = await ctx.ports.mdm.getCustomer(tenantId, customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");

      const generatedAt = ctx.clock.now();
      const validUntil = new Date(generatedAt.getTime() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const pdf = await quotePdf({
        quote,
        customerName: customer.name,
        generatedAt: generatedAt.toISOString(),
        validUntil,
      });
      reply.header("Content-Type", "application/pdf");
      reply.header(
        "Content-Disposition",
        `attachment; filename="freight-quote-${generatedAt.toISOString().slice(0, 10)}.pdf"`,
      );
      return reply.send(Buffer.from(pdf));
    },
  );
}
