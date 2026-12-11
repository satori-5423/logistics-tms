import { isValidEmail } from "./contacts.ts";

export type ImportKind = "customers" | "items";

export interface CsvTable {
  headers: string[];
  rows: string[][];
}

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

export const MAX_IMPORT_ROWS = 500;
export const MAX_IMPORT_BYTES = 1_000_000;

const CUSTOMER_HEADERS = ["name", "city", "contact", "phone", "email"] as const;
const CUSTOMER_REQUIRED = ["name"] as const;
const ITEM_HEADERS = [
  "sku",
  "name",
  "unit",
  "weight (kg)",
  "volume (m3)",
  "batch tracked",
  "expiry tracked",
] as const;
const ITEM_REQUIRED = ["sku", "name"] as const;

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase();
}

/** Parses RFC 4180 style CSV: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): CsvTable {
  const input = text.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  while (index < input.length) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      record.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }

  if (inQuotes) throw new CsvParseError("unterminated quoted field");
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const nonEmpty = records.filter((entry) => entry.some((cell) => cell.trim() !== ""));
  const [headerRow, ...dataRows] = nonEmpty;
  return { headers: headerRow ?? [], rows: dataRows };
}

export interface CustomerImportInput {
  name: string;
  city?: string;
  contactPhone?: string;
  email?: string;
}

export interface ItemImportInput {
  sku: string;
  name: string;
  unit?: string;
  weightKg?: number;
  volumeM3?: number;
  batchTracked?: boolean;
  expiryTracked?: boolean;
}

export type ImportInput = CustomerImportInput | ItemImportInput;

export type ImportErrorReason = "name" | "sku" | "email" | "number" | "boolean";

export interface ImportRow {
  line: number;
  input: ImportInput;
}

export interface ImportFailure {
  line: number;
  reason: ImportErrorReason;
}

export type ImportFileError = "empty" | "missingHeaders" | "tooManyRows";

export type ImportPlan =
  | { ok: true; rows: ImportRow[]; failures: ImportFailure[] }
  | { ok: false; error: ImportFileError; missing?: string[] };

function requiredHeaders(kind: ImportKind): readonly string[] {
  return kind === "customers" ? CUSTOMER_REQUIRED : ITEM_REQUIRED;
}

function acceptedHeaders(kind: ImportKind): readonly string[] {
  return kind === "customers" ? CUSTOMER_HEADERS : ITEM_HEADERS;
}

function displayHeader(name: string): string {
  return name
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function parseNumber(value: string): number | null {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
}

function parseBoolean(value: string): boolean | undefined | null {
  const text = value.trim().toLowerCase();
  if (text === "") return undefined;
  if (["yes", "true", "1"].includes(text)) return true;
  if (["no", "false", "0"].includes(text)) return false;
  return null;
}

/**
 * Validates the header row and every data row. Rows that fail validation are
 * reported with their line number; valid rows are returned in file order.
 */
export function planImport(kind: ImportKind, table: CsvTable): ImportPlan {
  if (table.rows.length === 0) return { ok: false, error: "empty" };
  if (table.rows.length > MAX_IMPORT_ROWS) return { ok: false, error: "tooManyRows" };

  const columns = new Map<string, number>();
  table.headers.forEach((header, index) => {
    const key = normalizeHeader(header);
    if (key && !columns.has(key)) columns.set(key, index);
  });

  const missing = requiredHeaders(kind).filter((header) => !columns.has(header));
  if (missing.length > 0) {
    return { ok: false, error: "missingHeaders", missing: missing.map(displayHeader) };
  }

  const accepted = new Set<string>(acceptedHeaders(kind));
  for (const header of columns.keys()) {
    if (!accepted.has(header)) columns.delete(header);
  }

  const cell = (row: string[], header: string): string => {
    const index = columns.get(header);
    return index === undefined ? "" : (row[index] ?? "").trim();
  };

  const rows: ImportRow[] = [];
  const failures: ImportFailure[] = [];

  table.rows.forEach((row, rowIndex) => {
    const line = rowIndex + 2;
    if (kind === "customers") {
      const name = cell(row, "name");
      const email = cell(row, "email");
      if (name === "") {
        failures.push({ line, reason: "name" });
        return;
      }
      if (email !== "" && !isValidEmail(email)) {
        failures.push({ line, reason: "email" });
        return;
      }
      const city = cell(row, "city");
      const phone = cell(row, "phone");
      rows.push({
        line,
        input: {
          name,
          ...(city ? { city } : {}),
          ...(phone ? { contactPhone: phone } : {}),
          ...(email ? { email } : {}),
        },
      });
      return;
    }

    const sku = cell(row, "sku");
    const name = cell(row, "name");
    if (sku === "") {
      failures.push({ line, reason: "sku" });
      return;
    }
    if (name === "") {
      failures.push({ line, reason: "name" });
      return;
    }
    const unit = cell(row, "unit");
    const weight = cell(row, "weight (kg)");
    const volume = cell(row, "volume (m3)");
    const batch = cell(row, "batch tracked");
    const expiry = cell(row, "expiry tracked");

    const weightKg = weight === "" ? undefined : parseNumber(weight);
    const volumeM3 = volume === "" ? undefined : parseNumber(volume);
    const batchTracked = parseBoolean(batch);
    const expiryTracked = parseBoolean(expiry);
    if (weightKg === null || volumeM3 === null) {
      failures.push({ line, reason: "number" });
      return;
    }
    if (batchTracked === null || expiryTracked === null) {
      failures.push({ line, reason: "boolean" });
      return;
    }
    rows.push({
      line,
      input: {
        sku,
        name,
        ...(unit ? { unit } : {}),
        ...(weightKg === undefined ? {} : { weightKg }),
        ...(volumeM3 === undefined ? {} : { volumeM3 }),
        ...(batchTracked === undefined ? {} : { batchTracked }),
        ...(expiryTracked === undefined ? {} : { expiryTracked }),
      },
    });
  });

  return { ok: true, rows, failures };
}

/** API error codes the import result maps to localized messages. */
const IMPORT_ERROR_CODES = [
  "VALIDATION_FAILED",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "UNPROCESSABLE",
  "INTERNAL",
] as const;

/** i18n key for a failed row; never exposes the server's internal message. */
export function importErrorKey(code: string | undefined): string {
  return code && (IMPORT_ERROR_CODES as readonly string[]).includes(code)
    ? `mdm.import.apiError.${code}`
    : "mdm.import.apiError.INTERNAL";
}

export type ImportOutcome = "success" | "partial" | "failed";

/** Chooses the toast tone for an import run. */
export function importOutcome(succeeded: number, failed: number): ImportOutcome {
  if (failed === 0) return "success";
  return succeeded === 0 ? "failed" : "partial";
}
