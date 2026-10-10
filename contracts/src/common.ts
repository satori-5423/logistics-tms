import { z } from "zod";

/** Stable identifier of a business aggregate. UUIDv4 formatted string. */
export const IdSchema = z.string().uuid();
export type Id = string;

export const TenantIdSchema = IdSchema;
export const UserIdSchema = IdSchema;
export const CustomerIdSchema = IdSchema;
export const WarehouseIdSchema = IdSchema;
export const ItemIdSchema = IdSchema;
export const CarriertIdSchema = IdSchema;
export const OrderIdSchema = IdSchema;
export const ShipmentIdSchema = IdSchema;
export const WaybillIdSchema = IdSchema;
export const InvoiceIdSchema = IdSchema;

export type TenantId = string;
export type UserId = string;
export type CustomerId = string;
export type WarehouseId = string;
export type ItemId = string;
export type CarrierId = string;
export type OrderId = string;
export type ShipmentId = string;
export type WaybillId = string;
export type InvoiceId = string;

/** ISO-8601 timestamp with timezone. */
export const TimestampSchema = z.string().datetime({ offset: true });
export type Timestamp = string;

/** ISO-8601 calendar date. */
export const DateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type DateOnly = string;

export const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  q: z.string().trim().max(200).optional(),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export function pageOf<T>(items: T[], page: number, pageSize: number, total: number): Page<T> {
  return { items, page, pageSize, total };
}

/** Money is always stored in minor units of the currency (e.g. cents). */
export const MoneySchema = z.object({
  amount: z.number().int(),
  currency: z.string().length(3),
});
export type Money = z.infer<typeof MoneySchema>;

export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_FAILED",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "UNPROCESSABLE",
  "INTERNAL",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
}

/**
 * Framework agnostic application error. Route handlers throw it and the API
 * layer translates it into an HTTP response.
 */
export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
    this.status = statusOf(code);
  }
}

function statusOf(code: ApiErrorCode): number {
  switch (code) {
    case "VALIDATION_FAILED":
      return 400;
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "UNPROCESSABLE":
      return 422;
    case "INTERNAL":
      return 500;
  }
}

export function notFound(entity: string): AppError {
  return new AppError("NOT_FOUND", `${entity} not found`);
}

export function conflict(message: string): AppError {
  return new AppError("CONFLICT", message);
}

/** Deterministic reference numbers such as ORD-2026-000123. */
export function formatReference(prefix: string, year: number, sequence: number): string {
  return `${prefix}-${year}-${String(sequence).padStart(6, "0")}`;
}
