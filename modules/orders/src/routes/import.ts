import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiErrorCode, CreateOrderInput, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requirePermission,
} from "@logistics/module-platform";
import { CsvParseError, parseCsv, type CsvRecord } from "../csv.ts";
import {
  ImportFormatError,
  MAX_IMPORT_BODY_BYTES,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_ROWS,
  resolveColumns,
  toCreateOrderInput,
  type ImportOrdersResult,
  type ImportRowResult,
  type ImportValidationReport,
  type ImportValidationRow,
} from "../import.ts";
import { createOrder, prepareOrder, type PreparedOrder, type RouteRuntime } from "./shared.ts";

const ImportOrdersBody = z.object({
  csv: z.string().min(1),
  dryRun: z.boolean().optional(),
});

const ImportOrdersQuery = z.object({
  dryRun: z.enum(["true", "false"]).optional(),
});

type ImportColumns = Parameters<typeof toCreateOrderInput>[1];

interface ValidImportRow {
  record: CsvRecord;
  input: CreateOrderInput;
  reference?: string;
  prepared: PreparedOrder;
}

interface ImportRowFailure {
  code: ApiErrorCode;
  message: string;
  details?: unknown;
}

async function validateImportRows(
  ctx: ModuleContext,
  tenantId: string,
  records: CsvRecord[],
  columns: ImportColumns,
): Promise<{
  report: ImportValidationReport;
  valid: ValidImportRow[];
  invalid: Map<number, ImportRowFailure>;
}> {
  const rowsByLine = new Map<number, ImportValidationRow>();
  const invalid = new Map<number, ImportRowFailure>();
  const candidates: Array<{ record: CsvRecord; input: CreateOrderInput; reference?: string }> = [];

  for (const record of records) {
    const converted = toCreateOrderInput(record, columns);
    if (!converted.ok) {
      const errors = converted.issues.map((issue) =>
        issue.path ? `${issue.path}: ${issue.message}` : issue.message,
      );
      const message = errors.join("; ");
      rowsByLine.set(record.line, { line: record.line, status: "INVALID", errors });
      invalid.set(record.line, { code: "VALIDATION_FAILED", message, details: converted.issues });
      continue;
    }
    candidates.push({
      record,
      input: converted.input,
      ...(converted.reference ? { reference: converted.reference } : {}),
    });
  }

  const seenReferences = new Set<string>();
  const uniqueCandidates: typeof candidates = [];
  for (const candidate of candidates) {
    if (!candidate.reference) {
      uniqueCandidates.push(candidate);
      continue;
    }
    if (seenReferences.has(candidate.reference)) {
      const message = `duplicate order reference: ${candidate.reference}`;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [message],
        reference: candidate.reference,
      });
      invalid.set(candidate.record.line, { code: "VALIDATION_FAILED", message });
      continue;
    }
    seenReferences.add(candidate.reference);
    uniqueCandidates.push(candidate);
  }

  const existingReferences = new Set<string>();
  if (seenReferences.size > 0) {
    const { rows } = await ctx.db.query<{ reference: string }>(
      `select reference from orders.sales_order where tenant_id = $1 and reference = any($2::text[])`,
      [tenantId, [...seenReferences]],
    );
    for (const row of rows) existingReferences.add(row.reference);
  }

  const valid: ValidImportRow[] = [];
  for (const candidate of uniqueCandidates) {
    if (candidate.reference && existingReferences.has(candidate.reference)) {
      const message = `order reference already exists: ${candidate.reference}`;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [message],
        reference: candidate.reference,
      });
      invalid.set(candidate.record.line, { code: "CONFLICT", message });
      continue;
    }

    try {
      const prepared = await prepareOrder(ctx, tenantId, candidate.input);
      valid.push({ ...candidate, prepared });
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "VALID",
        errors: [],
        ...(candidate.reference ? { reference: candidate.reference } : {}),
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      rowsByLine.set(candidate.record.line, {
        line: candidate.record.line,
        status: "INVALID",
        errors: [error.message],
        ...(candidate.reference ? { reference: candidate.reference } : {}),
      });
      invalid.set(candidate.record.line, {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      });
    }
  }

  const rows = records.map((record) => rowsByLine.get(record.line)!);
  const validCount = rows.filter((row) => row.status === "VALID").length;
  return {
    report: {
      total: rows.length,
      valid: validCount,
      invalid: rows.length - validCount,
      rows,
    },
    valid,
    invalid,
  };
}

export function registerOrderImportRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx } = runtime;

  async function handleImport(request: FastifyRequest, dryRun: boolean) {
    const tenantId = principalOf(request).tenantId;
    const body = parseBody(ImportOrdersBody, request.body);
    const shouldDryRun = dryRun || body.dryRun === true;
    if (Buffer.byteLength(body.csv, "utf8") > MAX_IMPORT_CSV_BYTES) {
      throw new AppError("VALIDATION_FAILED", `csv exceeds ${MAX_IMPORT_CSV_BYTES} bytes`);
    }

    const parsed = (() => {
      try {
        return parseCsv(body.csv);
      } catch (error) {
        if (error instanceof CsvParseError) throw new AppError("VALIDATION_FAILED", error.message);
        throw error;
      }
    })();
    if (parsed.header.length === 0) {
      throw new AppError("VALIDATION_FAILED", "csv must start with a header row");
    }
    if (parsed.records.length === 0) {
      throw new AppError("VALIDATION_FAILED", "csv contains no data rows");
    }
    if (parsed.records.length > MAX_IMPORT_ROWS) {
      throw new AppError(
        "VALIDATION_FAILED",
        `csv has ${parsed.records.length} data rows; maximum is ${MAX_IMPORT_ROWS}`,
      );
    }

    const columns = (() => {
      try {
        return resolveColumns(parsed.header);
      } catch (error) {
        if (error instanceof ImportFormatError) throw new AppError("VALIDATION_FAILED", error.message);
        throw error;
      }
    })();

    const validation = await validateImportRows(ctx, tenantId, parsed.records, columns);
    if (shouldDryRun) return validation.report;

    const validByLine = new Map(validation.valid.map((row) => [row.record.line, row]));
    const rows: ImportRowResult[] = [];
    for (const reportRow of validation.report.rows) {
      if (reportRow.status === "INVALID") {
        const failure = validation.invalid.get(reportRow.line)!;
        rows.push({ row: reportRow.line, status: "failed", error: failure });
        continue;
      }

      const candidate = validByLine.get(reportRow.line)!;
      try {
        const order = await createOrder(ctx, tenantId, candidate.input, {
          prepared: candidate.prepared,
          ...(candidate.reference ? { reference: candidate.reference } : {}),
        });
        rows.push({
          row: reportRow.line,
          status: "imported",
          orderId: order.id,
          reference: order.reference,
        });
      } catch (error) {
        if (error instanceof AppError) {
          rows.push({
            row: reportRow.line,
            status: "failed",
            error: {
              code: error.code,
              message: error.message,
              ...(error.details === undefined ? {} : { details: error.details }),
            },
          });
        } else {
          request.log.error({ err: error, row: reportRow.line }, "order import row failed");
          rows.push({
            row: reportRow.line,
            status: "failed",
            error: { code: "INTERNAL", message: "internal error" },
          });
        }
      }
    }

    const imported = rows.filter((row) => row.status === "imported").length;
    return {
      total: rows.length,
      imported,
      failed: rows.length - imported,
      rows,
    } satisfies ImportOrdersResult;
  }

  app.post(
    "/api/v1/orders/import",
    { preHandler: [requirePermission("orders:write")], bodyLimit: MAX_IMPORT_BODY_BYTES },
    async (request) => {
      const query = parseQuery(ImportOrdersQuery, request.query);
      return handleImport(request, query.dryRun === "true");
    },
  );

  app.post(
    "/api/v1/orders/import/validate",
    { preHandler: [requirePermission("orders:write")], bodyLimit: MAX_IMPORT_BODY_BYTES },
    async (request) => handleImport(request, true),
  );
}
