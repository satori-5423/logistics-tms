import type { FastifyInstance } from "fastify";
import type {
  ModuleContext,
  ReportingOperations,
  ReportingOperationsQuery,
  ReportingSummary,
  ReportingSummaryQuery,
} from "@logistics/contracts";
import {
  AppError,
  ReportingOperationsQuerySchema,
  ReportingSummaryQuerySchema,
} from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { ReportService } from "./report-service.ts";
import { isValidRange } from "./report-query.ts";

export function registerReportingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = new ReportService(ctx.db);

  app.get(
    "/api/v1/reporting/summary",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const parsed = parseQuery(ReportingSummaryQuerySchema, request.query);
      const query: ReportingSummaryQuery = {
        ...parsed,
        groupBy: parsed.groupBy ?? "customer",
      };
      if (!isValidRange(query.from, query.to)) {
        throw new AppError("VALIDATION_FAILED", "from must not be after to");
      }

      const rows = await service.summary(tenantId, query);
      if (query.groupBy === "customer") {
        const names = await ctx.ports.mdm.customerNames(
          tenantId,
          [...new Set(rows.map((row) => row.key))],
        );
        for (const row of rows) row.label = names.get(row.key) ?? row.key;
      }

      return {
        from: query.from,
        to: query.to,
        groupBy: query.groupBy,
        rows,
      } satisfies ReportingSummary;
    },
  );

  app.get(
    "/api/v1/reporting/operations",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const parsed = parseQuery(ReportingOperationsQuerySchema, request.query);
      const query: ReportingOperationsQuery = {
        ...parsed,
        groupBy: parsed.groupBy ?? "warehouse",
      };
      if (!isValidRange(query.from, query.to)) {
        throw new AppError("VALIDATION_FAILED", "from must not be after to");
      }

      const rows = await service.operations(tenantId, query);
      if (query.groupBy === "customer") {
        const names = await ctx.ports.mdm.customerNames(
          tenantId,
          [...new Set(rows.map((row) => row.key))],
        );
        for (const row of rows) row.label = names.get(row.key) ?? row.key;
      } else if (query.groupBy === "warehouse") {
        const names = await ctx.ports.mdm.warehouseNames(
          tenantId,
          [...new Set(rows.map((row) => row.key))],
        );
        for (const row of rows) row.label = names.get(row.key) ?? row.key;
      }

      return {
        from: query.from,
        to: query.to,
        groupBy: query.groupBy,
        rows,
      } satisfies ReportingOperations;
    },
  );
}
