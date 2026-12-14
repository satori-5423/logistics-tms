import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  ModuleContext,
  ReportingDefinition,
  ReportingDefinitionGroupBy,
  ReportingDefinitionSource,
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
  CreateReportingDefinitionInputSchema,
  IdSchema,
  ReportingKpiQuerySchema,
  ReportingOperationsQuerySchema,
  ReportingSummaryQuerySchema,
  RunReportingDefinitionInputSchema,
  UpdateReportingDefinitionInputSchema,
} from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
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

const DEFINITION_GROUP_BYS: Record<ReportingDefinitionSource, readonly ReportingDefinitionGroupBy[]> = {
  summary: ["customer", "route", "day"],
  operations: ["warehouse", "customer", "day"],
  kpi: ["warehouse", "customer", "day"],
};

const DEFAULT_DEFINITION_GROUP_BY: Record<ReportingDefinitionSource, ReportingDefinitionGroupBy> = {
  summary: "customer",
  operations: "warehouse",
  kpi: "warehouse",
};

interface DefinitionRow {
  id: string;
  name: string;
  description: string | null;
  source: ReportingDefinitionSource;
  group_by: ReportingDefinitionGroupBy;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

const DEFINITION_COLUMNS = `id, name, description, source, group_by, created_by, created_at, updated_at`;

function mapDefinition(row: DefinitionRow): ReportingDefinition {
  return {
    id: String(row.id),
    name: String(row.name),
    description: row.description === null ? null : String(row.description),
    source: row.source,
    groupBy: row.group_by,
    createdBy: String(row.created_by),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : new Date(row.updated_at).toISOString(),
  };
}

function assertDefinitionGroupBy(
  source: ReportingDefinitionSource,
  groupBy: ReportingDefinitionGroupBy,
): void {
  if (!DEFINITION_GROUP_BYS[source].includes(groupBy)) {
    throw new AppError(
      "VALIDATION_FAILED",
      `groupBy ${groupBy} is not supported for ${source} reports`,
    );
  }
}

function definitionIdOrNotFound(raw: unknown): string {
  const parsed = IdSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("NOT_FOUND", "report definition not found");
  return parsed.data;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "23505"
  );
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

  app.get(
    "/api/v1/reporting/definitions",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<DefinitionRow>(
        `select ${DEFINITION_COLUMNS}
           from reporting.report_definition
          where tenant_id = $1
          order by name asc, id asc
          limit 200`,
        [principal.tenantId],
      );
      return { items: rows.map(mapDefinition) };
    },
  );

  app.post(
    "/api/v1/reporting/definitions",
    { preHandler: [requirePermission("reporting:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const input = parseBody(CreateReportingDefinitionInputSchema, request.body);
      const groupBy = input.groupBy ?? DEFAULT_DEFINITION_GROUP_BY[input.source];
      assertDefinitionGroupBy(input.source, groupBy);
      let row: DefinitionRow;
      try {
        const { rows } = await ctx.db.query<DefinitionRow>(
          `insert into reporting.report_definition
             (id, tenant_id, name, description, source, group_by, created_by)
           values (gen_random_uuid(), $1, $2, $3, $4, $5, $6)
           returning ${DEFINITION_COLUMNS}`,
          [
            principal.tenantId,
            input.name,
            input.description ?? null,
            input.source,
            groupBy,
            principal.userId,
          ],
        );
        row = rows[0]!;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "report definition name already exists");
        }
        throw error;
      }
      const definition = mapDefinition(row);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "reporting.definition.create",
        entity: "report_definition",
        entityId: definition.id,
        data: { name: definition.name, source: definition.source, groupBy: definition.groupBy },
      });
      reply.code(201);
      return definition;
    },
  );

  app.patch(
    "/api/v1/reporting/definitions/:id",
    { preHandler: [requirePermission("reporting:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = definitionIdOrNotFound((request.params as { id?: unknown }).id);
      const input = parseBody(UpdateReportingDefinitionInputSchema, request.body);
      const { rows: existingRows } = await ctx.db.query<DefinitionRow>(
        `select ${DEFINITION_COLUMNS}
           from reporting.report_definition
          where tenant_id = $1 and id = $2`,
        [principal.tenantId, id],
      );
      const existing = existingRows[0];
      if (!existing) throw new AppError("NOT_FOUND", "report definition not found");
      const source = input.source ?? existing.source;
      const groupBy =
        input.groupBy ??
        (input.source !== undefined && input.source !== existing.source
          ? DEFAULT_DEFINITION_GROUP_BY[source]
          : existing.group_by);
      assertDefinitionGroupBy(source, groupBy);
      let updated: DefinitionRow;
      try {
        const { rows } = await ctx.db.query<DefinitionRow>(
          `update reporting.report_definition
              set name = $3,
                  description = $4,
                  source = $5,
                  group_by = $6,
                  updated_at = now()
            where tenant_id = $1 and id = $2
            returning ${DEFINITION_COLUMNS}`,
          [
            principal.tenantId,
            id,
            input.name ?? existing.name,
            input.description !== undefined ? input.description : existing.description,
            source,
            groupBy,
          ],
        );
        updated = rows[0]!;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "report definition name already exists");
        }
        throw error;
      }
      const definition = mapDefinition(updated);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "reporting.definition.update",
        entity: "report_definition",
        entityId: definition.id,
        data: { name: definition.name, source: definition.source, groupBy: definition.groupBy },
      });
      return definition;
    },
  );

  app.delete(
    "/api/v1/reporting/definitions/:id",
    { preHandler: [requirePermission("reporting:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = definitionIdOrNotFound((request.params as { id?: unknown }).id);
      const { rows } = await ctx.db.query<DefinitionRow>(
        `delete from reporting.report_definition
          where tenant_id = $1 and id = $2
          returning ${DEFINITION_COLUMNS}`,
        [principal.tenantId, id],
      );
      const deleted = rows[0];
      if (!deleted) throw new AppError("NOT_FOUND", "report definition not found");
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "reporting.definition.delete",
        entity: "report_definition",
        entityId: String(deleted.id),
        data: { name: String(deleted.name) },
      });
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/reporting/definitions/:id/run",
    { preHandler: [requirePermission("reporting:read")] },
    async (request) => {
      const principal = principalOf(request);
      const id = definitionIdOrNotFound((request.params as { id?: unknown }).id);
      const input = parseBody(RunReportingDefinitionInputSchema, request.body);
      if (!isValidRange(input.from, input.to)) {
        throw new AppError("VALIDATION_FAILED", "from must not be after to");
      }
      const { rows } = await ctx.db.query<DefinitionRow>(
        `select ${DEFINITION_COLUMNS}
           from reporting.report_definition
          where tenant_id = $1 and id = $2`,
        [principal.tenantId, id],
      );
      const row = rows[0];
      if (!row) throw new AppError("NOT_FOUND", "report definition not found");
      const definition = mapDefinition(row);
      const base = {
        from: input.from,
        to: input.to,
        ...(input.customerId === undefined ? {} : { customerId: input.customerId }),
      };
      if (definition.source === "summary") {
        const query: ReportingSummaryQuery = {
          ...base,
          groupBy: definition.groupBy as ReportingSummaryQuery["groupBy"],
        };
        const items = await loadSummary(principal.tenantId, query);
        return {
          definition,
          report: { from: query.from, to: query.to, groupBy: query.groupBy, rows: items },
        };
      }
      if (definition.source === "operations") {
        const query: ReportingOperationsQuery = {
          ...base,
          groupBy: definition.groupBy as ReportingOperationsQuery["groupBy"],
        };
        const items = await loadOperations(principal.tenantId, query);
        return {
          definition,
          report: { from: query.from, to: query.to, groupBy: query.groupBy, rows: items },
        };
      }
      const query: ReportingKpiQuery = {
        ...base,
        groupBy: definition.groupBy as ReportingKpiQuery["groupBy"],
      };
      const items = await loadKpi(principal.tenantId, query);
      return {
        definition,
        report: { from: query.from, to: query.to, groupBy: query.groupBy, rows: items },
      };
    },
  );
}
