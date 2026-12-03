import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { StatementScheduleService } from "../statement-schedule-service.ts";
import { createStatementService, parseId, recordAudit } from "./shared.ts";

const StatementScheduleInput = z.object({
  customerId: IdSchema.nullable().optional(),
  cadence: z.enum(["WEEKLY", "MONTHLY"]),
  nextRunOn: DateOnlySchema,
  active: z.boolean().optional(),
});

const StatementScheduleUpdate = StatementScheduleInput.partial();

const GenerateDueQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

export function registerStatementScheduleRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const statements = createStatementService(ctx);
  const schedules = new StatementScheduleService(ctx.db, statements);

  app.get(
    "/api/v1/billing/statement-schedules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await schedules.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/statement-schedules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(StatementScheduleInput, request.body);
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const schedule = await schedules.create(tenantId, input);
      await recordAudit(ctx, request, "statement_schedule.create", "statement_schedule", schedule.id, {
        customerId: schedule.customerId,
        cadence: schedule.cadence,
        nextRunOn: schedule.nextRunOn,
      });
      reply.code(201);
      return schedule;
    },
  );

  app.patch(
    "/api/v1/billing/statement-schedules/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(StatementScheduleUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      if (typeof input.customerId === "string") {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const schedule = await schedules.update(tenantId, id, input);
      if (!schedule) throw new AppError("NOT_FOUND", "statement schedule not found");
      await recordAudit(ctx, request, "statement_schedule.update", "statement_schedule", id, {
        fields: Object.keys(input),
      });
      return schedule;
    },
  );

  app.patch(
    "/api/v1/billing/statement-schedules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const schedule = await schedules.archive(tenantOf(request), id);
      if (!schedule) throw new AppError("NOT_FOUND", "statement schedule not found");
      await recordAudit(ctx, request, "statement_schedule.archive", "statement_schedule", id, {});
      return schedule;
    },
  );

  app.post(
    "/api/v1/billing/statement-schedules/generate-due",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const query = parseQuery(GenerateDueQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      const report = await schedules.generateDue(tenantOf(request), asOf);
      await recordAudit(ctx, request, "statement_schedule.generate", "statement_schedule", tenantOf(request), {
        asOf: report.asOf,
        generated: report.generated,
        skipped: report.skipped,
      });
      return report;
    },
  );
}
