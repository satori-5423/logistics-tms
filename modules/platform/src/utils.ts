import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { principalOf } from "./http.ts";

/**
 * Shared helpers exported through `@logistics/module-platform` so modules do
 * not keep near-identical copies of timestamp, CSV, audit and route helpers.
 */

export function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

export function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : iso(value);
}

export function dateOnly(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

const IdParams = z.object({ id: IdSchema });

export function parseId(params: unknown): string {
  const result = IdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.id;
}

export async function recordAudit(
  ctx: ModuleContext,
  request: FastifyRequest,
  action: string,
  entity: string,
  entityId: string,
  data: unknown,
): Promise<void> {
  const principal = principalOf(request);
  await ctx.ports.audit.record({
    tenantId: principal.tenantId,
    actorUserId: principal.userId,
    action,
    entity,
    entityId,
    data,
  });
}

export function sendCsv(reply: FastifyReply, filename: string, csv: string): FastifyReply {
  reply.header("Content-Type", "text/csv; charset=utf-8");
  reply.header("Content-Disposition", `attachment; filename="${filename}"`);
  return reply.send(csv);
}

/**
 * Escape one CSV cell and neutralise spreadsheet formula injection. Mirrors
 * the frontend `escapeCsvCell` helper for API-generated exports.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (text === "") return "";
  if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvRow(values: readonly unknown[]): string {
  return values.map(csvCell).join(",");
}

/** Standard PDF Helvetica only covers Latin-1; replace other glyphs with "?". */
export function latin1Text(value: string): string {
  return value.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

export interface PdfTextMeasurer {
  widthOfTextAtSize(text: string, size: number): number;
}

/** Truncate text with an ellipsis so it fits inside a PDF cell width. */
export function fitPdfText(
  text: string,
  font: PdfTextMeasurer,
  size: number,
  maxWidth: number,
): string {
  const safe = latin1Text(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let result = safe;
  while (result.length > 0 && font.widthOfTextAtSize(`${result}...`, size) > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}...`;
}

const FRACTION_DIGITS = new Map<string, number>();

/** ISO 4217 minor-unit digits, cached; unknown codes fall back to 2. */
export function currencyFractionDigits(currency: string): number {
  const code = currency.toUpperCase();
  const cached = FRACTION_DIGITS.get(code);
  if (cached !== undefined) return cached;

  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  FRACTION_DIGITS.set(code, digits);
  return digits;
}

/** Format integer minor units for PDF/CSV output (for example `12.34 CNY`). */
export function formatMinorMoney(amount: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency.toUpperCase()}`;
}

/** Common driver-scoped waybill authorization helpers shared by modules. */
export function driverWaybillNotFound(): AppError {
  return new AppError("NOT_FOUND", "waybill not found");
}

export async function assertDriverAssigned(
  ctx: ModuleContext,
  tenantId: string,
  waybillNo: string,
  driverUserId: string,
): Promise<void> {
  if (!ctx.ports.transport.getDriverUserId) throw driverWaybillNotFound();
  const assigned = await ctx.ports.transport.getDriverUserId(tenantId, waybillNo);
  if (!assigned || assigned !== driverUserId) throw driverWaybillNotFound();
}
