import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import {
  DriverExpenseService,
  type DriverExpenseCategory,
  type DriverExpenseStatus,
} from "../driver-expense-service.ts";
import { isValidDateOnly } from "../fx-rate-service.ts";
import { parseId, recordAudit } from "./shared.ts";

const ValidDateOnly = DateOnlySchema.refine(isValidDateOnly, "invalid date");

const CategorySchema = z.enum(["TOLL", "FUEL", "PARKING", "OTHER"]);
const StatusSchema = z.enum(["SUBMITTED", "APPROVED", "REJECTED"]);

const CurrencySchema = z
  .string()
  .trim()
  .length(3)
  .regex(/^[A-Za-z]{3}$/, "currency must be 3 letters")
  .transform((value) => value.toUpperCase());

const DriverExpenseInput = z.object({
  category: CategorySchema,
  amount: z.number().int().positive().max(2_147_483_647),
  currency: CurrencySchema,
  incurredOn: ValidDateOnly,
  note: z.string().trim().max(500).nullable().optional(),
});

const DriverExpenseListQuery = z.object({
  status: StatusSchema.optional(),
  waybillNo: z.string().max(64).optional(),
});

const ReviewInput = z.object({
  note: z.string().trim().max(500).nullable().optional(),
});

function driverWaybillNotFound(): AppError {
  return new AppError("NOT_FOUND", "waybill not found");
}

async function assertDriverAssigned(
  ctx: ModuleContext,
  tenantId: string,
  waybillNo: string,
  driverUserId: string,
): Promise<void> {
  if (!ctx.ports.transport.getDriverUserId) throw driverWaybillNotFound();
  const assigned = await ctx.ports.transport.getDriverUserId(tenantId, waybillNo);
  if (!assigned || assigned !== driverUserId) throw driverWaybillNotFound();
}

export function registerDriverExpenseRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const expenses = new DriverExpenseService(ctx.db);

  app.post(
    "/api/v1/driver/waybills/:waybillNo/expenses",
    { preHandler: [requirePermission("driver:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertDriverAssigned(
        ctx,
        principal.tenantId,
        params.waybillNo,
        principal.userId,
      );
      const input = parseBody(DriverExpenseInput, request.body);
      const expense = await expenses.create(principal.tenantId, {
        waybillNo: params.waybillNo,
        driverUserId: principal.userId,
        category: input.category as DriverExpenseCategory,
        amount: input.amount,
        currency: input.currency,
        incurredOn: input.incurredOn,
        note: input.note,
      });
      await recordAudit(ctx, request, "driver_expense.submit", "driver_expense", expense.id, {
        waybillNo: expense.waybillNo,
        category: expense.category,
        amount: expense.amount,
        currency: expense.currency,
        incurredOn: expense.incurredOn,
      });
      reply.code(201);
      return expense;
    },
  );

  app.get(
    "/api/v1/driver/waybills/:waybillNo/expenses",
    { preHandler: [requirePermission("driver:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      await assertDriverAssigned(
        ctx,
        principal.tenantId,
        params.waybillNo,
        principal.userId,
      );
      const items = await expenses.listForWaybill(principal.tenantId, params.waybillNo);
      return { items };
    },
  );

  app.get(
    "/api/v1/billing/driver-expenses",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(DriverExpenseListQuery, request.query);
      const items = await expenses.list(tenantOf(request), {
        status: query.status as DriverExpenseStatus | undefined,
        waybillNo: query.waybillNo,
      });
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/driver-expenses/:id/approve",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const input = parseBody(ReviewInput, request.body ?? {});
      const expense = await expenses.review(
        principal.tenantId,
        id,
        principal.userId,
        "APPROVED",
        input.note,
      );
      if (!expense) throw new AppError("NOT_FOUND", "driver expense not found");
      await recordAudit(ctx, request, "driver_expense.approve", "driver_expense", id, {
        waybillNo: expense.waybillNo,
        status: expense.status,
        note: expense.reviewNote,
      });
      return expense;
    },
  );

  app.post(
    "/api/v1/billing/driver-expenses/:id/reject",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const input = parseBody(ReviewInput, request.body ?? {});
      const expense = await expenses.review(
        principal.tenantId,
        id,
        principal.userId,
        "REJECTED",
        input.note,
      );
      if (!expense) throw new AppError("NOT_FOUND", "driver expense not found");
      await recordAudit(ctx, request, "driver_expense.reject", "driver_expense", id, {
        waybillNo: expense.waybillNo,
        status: expense.status,
        note: expense.reviewNote,
      });
      return expense;
    },
  );
}
