import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { DisputeService } from "../dispute-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const DisputeStatusSchema = z.enum(["OPEN", "UNDER_REVIEW", "ACCEPTED", "REJECTED"]);

const DisputeListQuery = z.object({
  status: DisputeStatusSchema.optional(),
  invoiceId: IdSchema.optional(),
});

const DisputeInput = z.object({
  invoiceId: IdSchema,
  chargeId: IdSchema.nullable().optional(),
  reason: z.string().trim().min(1).max(2000),
});

const DisputeUpdate = z.object({
  status: DisputeStatusSchema.optional(),
  resolutionNote: z.string().trim().max(2000).nullable().optional(),
});

export function registerDisputeRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const disputes = new DisputeService(ctx.db);

  app.get(
    "/api/v1/billing/disputes",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(DisputeListQuery, request.query);
      const items = await disputes.list(tenantOf(request), query);
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/disputes",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(DisputeInput, request.body);
      const dispute = await disputes.create(tenantOf(request), input);
      await recordAudit(ctx, request, "dispute.create", "dispute", dispute.id, {
        invoiceId: dispute.invoiceId,
        chargeId: dispute.chargeId,
      });
      reply.code(201);
      return dispute;
    },
  );

  app.patch(
    "/api/v1/billing/disputes/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(DisputeUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const dispute = await disputes.update(tenantOf(request), id, input);
      if (!dispute) throw new AppError("NOT_FOUND", "dispute not found");
      await recordAudit(ctx, request, "dispute.update", "dispute", id, {
        fields: Object.keys(input),
        status: dispute.status,
      });
      return dispute;
    },
  );
}
