import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateStatementInputSchema, IdSchema, StatementStatusSchema } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requireAuth, requirePermission, tenantOf } from "@logistics/module-platform";
import { FxRateService } from "../fx-rate-service.ts";
import { csvLanguage, statementCsv } from "../statement-csv.ts";
import { assertVisible, BaseCurrencyQuerySchema, createStatementService, customerScope, parseId, recordAudit, sendCsv } from "./shared.ts";

const StatementListQuery = z.object({
  customerId: IdSchema.optional(),
  status: StatementStatusSchema.optional(),
});

export function registerStatementRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const statements = createStatementService(ctx);
  const fxRates = new FxRateService(ctx.db);

  app.get("/api/v1/statements", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const query = parseQuery(StatementListQuery, request.query);
    const items = await statements.list(principal.tenantId, {
      customerId: scope ?? query.customerId,
      status: query.status,
    });
    return { items };
  });

  app.post(
    "/api/v1/statements",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateStatementInputSchema, request.body);
      const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");

      const statement = await statements.generate(tenantId, input);
      await recordAudit(ctx, request, "statement.generate", "statement", statement.id, {
        customerId: statement.customerId,
        periodStart: statement.periodStart,
        periodEnd: statement.periodEnd,
        chargeCount: statement.chargeCount,
      });
      reply.code(201);
      return statement;
    },
  );

  app.get("/api/v1/statements/:id", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const query = parseQuery(BaseCurrencyQuerySchema, request.query);
    const statement = await statements.get(principal.tenantId, parseId(request.params));
    if (!statement) throw new AppError("NOT_FOUND", "statement not found");
    assertVisible(principal, statement.customerId, "statement");
    if (query.baseCurrency === undefined) return statement;

    const conversion = await fxRates.convertForReport(principal.tenantId, {
      from: statement.totalAmount.currency,
      to: query.baseCurrency,
      amount: statement.totalAmount.amount,
      asOf: statement.periodEnd,
    });
    return {
      ...statement,
      baseConversion: {
        baseCurrency: query.baseCurrency,
        amount: conversion.converted,
        rate: conversion.rate,
        effectiveDate: conversion.effectiveDate,
        asOf: conversion.asOf,
      },
    };
  });

  app.post(
    "/api/v1/statements/:id/lock",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const statement = await statements.lock(tenantId, id);
      if (!statement) throw new AppError("NOT_FOUND", "statement not found");
      await recordAudit(ctx, request, "statement.lock", "statement", statement.id, {
        customerId: statement.customerId,
      });
      return statement;
    },
  );

  app.get(
    "/api/v1/statements/:id/export",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const statement = await statements.get(principal.tenantId, id);
      if (!statement) throw new AppError("NOT_FOUND", "statement not found");
      assertVisible(principal, statement.customerId, "statement");

      const names = await ctx.ports.mdm.customerNames(principal.tenantId, [statement.customerId]);
      const statementNo = await statements.statementNumber(principal.tenantId, id);
      if (!statementNo) throw new AppError("INTERNAL", "statement number missing");
      const csv = statementCsv(statement, {
        language: csvLanguage(request.headers["accept-language"] as string | undefined),
        customerName: names.get(statement.customerId) ?? "",
        statementNo,
      });
      return sendCsv(reply, `${statementNo}.csv`, csv);
    },
  );
}
