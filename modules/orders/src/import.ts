import type { ApiErrorCode, CreateOrderInput } from "@logistics/contracts";
import { CreateOrderInputSchema } from "@logistics/contracts";
import type { CsvRecord } from "./csv.ts";

/** The CSV body may contain at most 2 MiB of text. */
export const MAX_IMPORT_CSV_BYTES = 2 * 1024 * 1024;

/** One data row is one single-line order. */
export const MAX_IMPORT_ROWS = 500;

/** JSON escaping can more than double the CSV size, so the HTTP body limit is wider. */
export const MAX_IMPORT_BODY_BYTES = MAX_IMPORT_CSV_BYTES * 3 + 64 * 1024;

export const REQUIRED_COLUMNS = ["customerId", "warehouseId", "itemId", "quantity"] as const;

const COLUMN_NAMES = [
  ...REQUIRED_COLUMNS,
  "reference",
  "batch",
  "expiryDate",
  "requestedDate",
  "remark",
] as const;
type ColumnName = (typeof COLUMN_NAMES)[number];

const CANONICAL_COLUMN = new Map<string, ColumnName>(COLUMN_NAMES.map((name) => [name.toLowerCase(), name]));

export class ImportFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportFormatError";
  }
}

export interface ImportIssue {
  path: string;
  message: string;
}

export type ImportRowResult =
  | {
      row: number;
      status: "imported";
      orderId: string;
      reference: string;
    }
  | {
      row: number;
      status: "failed";
      error: {
        code: ApiErrorCode;
        message: string;
        details?: unknown;
      };
    };

export interface ImportOrdersResult {
  total: number;
  imported: number;
  failed: number;
  rows: ImportRowResult[];
}

/**
 * Map the header row to canonical column positions. Column matching is
 * case-insensitive and unknown columns are ignored, because customer
 * spreadsheets often carry extra notes that the TMS does not need.
 */
export function resolveColumns(header: string[]): Map<ColumnName, number> {
  const columns = new Map<ColumnName, number>();
  for (const [index, raw] of header.entries()) {
    const name = raw.trim();
    if (!name) throw new ImportFormatError(`empty column name at position ${index + 1}`);
    const canonical = CANONICAL_COLUMN.get(name.toLowerCase());
    if (!canonical) continue;
    if (columns.has(canonical)) throw new ImportFormatError(`duplicate column: ${canonical}`);
    columns.set(canonical, index);
  }

  const missing = REQUIRED_COLUMNS.filter((name) => !columns.has(name));
  if (missing.length > 0) {
    throw new ImportFormatError(`missing required columns: ${missing.join(", ")}`);
  }
  return columns;
}

function cell(record: CsvRecord, columns: Map<ColumnName, number>, name: ColumnName): string {
  const index = columns.get(name);
  if (index === undefined) return "";
  return (record.values[index] ?? "").trim();
}

export interface ImportValidationRow {
  line: number;
  status: "VALID" | "INVALID";
  errors: string[];
  reference?: string;
}

export interface ImportValidationReport {
  total: number;
  valid: number;
  invalid: number;
  rows: ImportValidationRow[];
}

export type RowInputResult =
  | { ok: true; input: CreateOrderInput; reference?: string }
  | { ok: false; issues: ImportIssue[] };

/**
 * Build the existing CreateOrderInput from one CSV row and run it through the
 * same zod schema as POST /orders. A row is one order with exactly one line.
 */
export function toCreateOrderInput(record: CsvRecord, columns: Map<ColumnName, number>): RowInputResult {
  const customerId = cell(record, columns, "customerId");
  const warehouseId = cell(record, columns, "warehouseId");
  const itemId = cell(record, columns, "itemId");
  const quantityText = cell(record, columns, "quantity");
  const reference = cell(record, columns, "reference");
  const batch = cell(record, columns, "batch");
  const expiryDate = cell(record, columns, "expiryDate");
  const requestedDate = cell(record, columns, "requestedDate");
  const remark = cell(record, columns, "remark");

  if (reference.length > 100) {
    return { ok: false, issues: [{ path: "reference", message: "Too long" }] };
  }

  const line: Record<string, unknown> = {};
  if (itemId) line["itemId"] = itemId;
  if (quantityText) line["quantity"] = Number(quantityText);
  if (batch) line["batch"] = batch;
  if (expiryDate) line["expiryDate"] = expiryDate;

  const candidate: Record<string, unknown> = { lines: [line] };
  if (customerId) candidate["customerId"] = customerId;
  if (warehouseId) candidate["warehouseId"] = warehouseId;
  if (requestedDate) candidate["requestedDate"] = requestedDate;
  if (remark) candidate["remark"] = remark;

  const parsed = CreateOrderInputSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    };
  }
  return reference ? { ok: true, input: parsed.data, reference } : { ok: true, input: parsed.data };
}

export function issuesMessage(issues: ImportIssue[]): string {
  return issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)).join("; ");
}
