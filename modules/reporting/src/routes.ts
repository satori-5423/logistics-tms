import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  ModuleContext,
  ReportingKpi,
  ReportingKpiQuery,
  ReportingKpiRow,
  ReportingOperations,
  ReportingOperationsQuery,
  ReportingOperationsRow,
  ReportingSummary,
  ReportingSummaryQuery,
  ReportingSummaryRow,
} from "@logistics/contracts";
import {
  AppError,
  ReportingKpiQuerySchema,
  ReportingOperationsQuerySchema,
  ReportingSummaryQuerySchema,
} from "@logistics/contracts";
import { parseQuery, requireAuth, requireCustomer, requirePermission, tenantOf } from "@logistics/module-platform";
import { operationsCsv, summaryCsv } from "./report-csv.ts";
import { kpiPdf, operationsPdf, summaryPdf } from "./report-pdf-data.ts";
import { reportPdf } from "./report-pdf.ts";
import { ReportService } from "./report-service.ts";
import { isValidRange } from "./report-query.ts";

function sendCsv(reply: FastifyReply, filename: string, csv: string): FastifyReply {
  reply.header("Content-Type", "text/csv; charset=utf-8");
  reply.header("Content-Disposition", `attachment; filename="${filename}"`);
  return reply.send(csv);
}

async function sendPdf(
  reply: FastifyReply,
  filename: string,
  input: Parameters<typeof reportPdf>[0],
): Promise<FastifyReply> {
  const bytes = await reportPdf(input);
  reply.header("Content-Type", "application/pdf");
  reply.header("Content-Disposition", `attachment; filename="${filename}"`);
  return reply.send(Buffer.from(bytes));
}

export function registerReportingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = new ReportService(ctx.db);

  async function loadSummary(
    tenantId: string,
    query: ReportingSummaryQuery,
  ): Promise<ReportingSummaryRow[]> {
    const rows = await service.summary(tenantId, query);
    if (query.groupBy === "customer") {
      const names = await ctx.ports.mdm.customerNames(
        tenantId,
        [...new Set(rows.map((row) => row.key))],
      );
      for (const row of rows) row.label = names.get(row.key) ?? row.key;
    }
    return rows;
  }

  async function loadOperations(
    tenantId: string,
    query: ReportingOperationsQuery,
  ): Promise<ReportingOperationsRow[]> {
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
    return rows;
  }

  function summaryQuery(raw: unknown): ReportingSummaryQuery {
    const parsed = parseQuery(ReportingSummaryQuerySchema, raw);
    const query: ReportingSummaryQuery = { ...parsed, groupBy: parsed.groupBy ?? "customer" };
    if (!isValidRange(query.from, query.to)) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }
    return query;
  }

  function operationsQuery(raw: unknown): ReportingOperationsQuery {
    const parsed = parseQuery(ReportingOperationsQuerySchema, raw);
    const query: ReportingOperationsQuery = { ...parsed, groupBy: parsed.groupBy ?? "warehouse" };
    if (!isValidRange(query.from, query.to)) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }
    return query;
  }

  function kpiQuery(raw: unknown): ReportingKpiQuery {
    const parsed = parseQuery(ReportingKpiQuerySchema, raw);
    const query: ReportingKpiQuery = { ...parsed, groupBy: parsed.groupBy ?? "warehouse" };
    if (!isValidRange(query.from, query.to)) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }
    return query;
  }

  async function loadKpi(
    tenantId: string,
    query: ReportingKpiQuery,
  ): Promise<ReportingKpiRow[]> {
    const rows = await service.kpi(tenantId, query);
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
    return rows;
  }

  app.get(
    "/api/v1/reporting/summary",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const query = summaryQuery(request.query);
      const rows = await loadSummary(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingSummary;
    },
  );

  app.get(
    "/api/v1/reporting/summary/export",
    { preHandler: [requirePermission("reporting:read")] },
    async (request, reply) => {
      const query = summaryQuery(request.query);
      const rows = await loadSummary(tenantOf(request), query);
      return sendCsv(reply, `reporting-summary-${query.from}-${query.to}.csv`, summaryCsv(rows));
    },
  );

  app.get(
    "/api/v1/reporting/summary/export.pdf",
    { preHandler: [requirePermission("reporting:read")] },
    async (request, reply) => {
      const query = summaryQuery(request.query);
      const rows = await loadSummary(tenantOf(request), query);
      return sendPdf(
        reply,
        `reporting-summary-${query.from}-${query.to}.pdf`,
        summaryPdf(rows, query),
      );
    },
  );

  app.get(
    "/api/v1/reporting/operations",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const query = operationsQuery(request.query);
      const rows = await loadOperations(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingOperations;
    },
  );

  app.get(
    "/api/v1/reporting/operations/export",
    { preHandler: [requirePermission("reporting:read")] },
    async (request, reply) => {
      const query = operationsQuery(request.query);
      const rows = await loadOperations(tenantOf(request), query);
      return sendCsv(
        reply,
        `reporting-operations-${query.from}-${query.to}.csv`,
        operationsCsv(rows),
      );
    },
  );

  app.get(
    "/api/v1/reporting/operations/export.pdf",
    { preHandler: [requirePermission("reporting:read")] },
    async (request, reply) => {
      const query = operationsQuery(request.query);
      const rows = await loadOperations(tenantOf(request), query);
      return sendPdf(
        reply,
        `reporting-operations-${query.from}-${query.to}.pdf`,
        operationsPdf(rows, query),
      );
    },
  );

  app.get(
    "/api/v1/reporting/kpi",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const query = kpiQuery(request.query);
      const rows = await loadKpi(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingKpi;
    },
  );

  app.get(
    "/api/v1/reporting/kpi/export.pdf",
    { preHandler: [requirePermission("reporting:read")] },
    async (request, reply) => {
      const query = kpiQuery(request.query);
      const rows = await loadKpi(tenantOf(request), query);
      return sendPdf(reply, `reporting-kpi-${query.from}-${query.to}.pdf`, kpiPdf(rows, query));
    },
  );

  app.get(
    "/api/v1/customer/reports/summary",
    { preHandler: [requireAuth()] },
    async (request) => {
      const customerId = requireCustomer(request);
      const query = { ...summaryQuery(request.query), customerId };
      const rows = await loadSummary(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingSummary;
    },
  );

  app.get(
    "/api/v1/customer/reports/operations",
    { preHandler: [requireAuth()] },
    async (request) => {
      const customerId = requireCustomer(request);
      const query = { ...operationsQuery(request.query), customerId };
      const rows = await loadOperations(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingOperations;
    },
  );

  app.get(
    "/api/v1/customer/reports/kpi",
    { preHandler: [requireAuth()] },
    async (request) => {
      const customerId = requireCustomer(request);
      const query = { ...kpiQuery(request.query), customerId };
      const rows = await loadKpi(tenantOf(request), query);
      return { from: query.from, to: query.to, groupBy: query.groupBy, rows } satisfies ReportingKpi;
    },
  );
}
