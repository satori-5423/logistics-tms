import type { Order, OrderStatus } from "@logistics/contracts";
import { ApiError } from "@logistics/api-client";

/** Order statuses in the order the console lists them. */
export const ORDER_STATUSES: readonly OrderStatus[] = [
  "DRAFT",
  "PENDING_APPROVAL",
  "CREATED",
  "ALLOCATED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
];

/** Single-order actions exposed by the orders API. */
export type OrderAction = "allocate" | "ship" | "cancel" | "approve";

/** Actions that can be applied to several selected orders at once. */
export type BatchAction = Extract<OrderAction, "allocate" | "cancel">;

/**
 * Mirrors the status guards of the orders module: only CREATED orders can be
 * allocated, and only CREATED or ALLOCATED orders can be cancelled.
 */
export function isEligible(order: Pick<Order, "status">, action: BatchAction): boolean {
  if (action === "allocate") return order.status === "CREATED";
  return order.status === "CREATED" || order.status === "ALLOCATED";
}

/** Splits a selection into orders the batch action can run on and the rest. */
export function partitionForBatch(
  orders: readonly Order[],
  action: BatchAction,
): { eligible: Order[]; skipped: Order[] } {
  const eligible: Order[] = [];
  const skipped: Order[] = [];
  for (const order of orders) {
    if (isEligible(order, action)) eligible.push(order);
    else skipped.push(order);
  }
  return { eligible, skipped };
}

/** Approval is only possible while an order waits for review. */
export function canApproveOrder(order: Pick<Order, "status">): boolean {
  return order.status === "PENDING_APPROVAL";
}

export function canRejectOrder(order: Pick<Order, "status">): boolean {
  return order.status === "PENDING_APPROVAL";
}

/** Matches the backend limit for the optional rejection reason. */
export const MAX_REJECT_REASON = 500;

/** Priority only influences the order in which CREATED orders get stock. */
export const MIN_ORDER_PRIORITY = 0;
export const MAX_ORDER_PRIORITY = 100;

/** The API only accepts priority edits while the order waits for allocation. */
export function canEditPriority(order: Pick<Order, "status">): boolean {
  return order.status === "CREATED";
}

/** Parses the priority input; null means the value is not a valid 0..100 integer. */
export function parsePriorityInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= MIN_ORDER_PRIORITY && value <= MAX_ORDER_PRIORITY ? value : null;
}

/** True when the parsed value differs from the stored priority. */
export function isPriorityChange(order: Pick<Order, "priority">, value: number | null): boolean {
  return value !== null && value !== (order.priority ?? 0);
}

export function isRejectReasonValid(reason: string): boolean {
  return reason.trim().length <= MAX_REJECT_REASON;
}

/** Rejection reasons are optional; empty or blank input means "no reason". */
export function toRejectInput(reason: string): { reason?: string } | null {
  const text = reason.trim();
  if (text.length > MAX_REJECT_REASON) return null;
  return text ? { reason: text } : {};
}

export interface SplitLineInput {
  lineId: string;
  quantity: number;
}

export type SplitValidation =
  | { ok: true; lines: SplitLineInput[] }
  | { ok: false; reason: "invalid" | "empty" | "noRemaining" };

/**
 * Builds the split payload from the per-line inputs. Blank inputs count as zero;
 * the original order must keep at least one unit so the API does not reject it.
 */
export function validateSplit(
  order: Pick<Order, "lines">,
  quantities: Record<string, string>,
): SplitValidation {
  const lines: SplitLineInput[] = [];
  for (const line of order.lines) {
    const raw = (quantities[line.id] ?? "0").trim();
    if (raw === "") continue;
    if (!/^\d+$/.test(raw)) return { ok: false, reason: "invalid" };
    const quantity = Number(raw);
    if (quantity > line.quantity) return { ok: false, reason: "invalid" };
    if (quantity > 0) lines.push({ lineId: line.id, quantity });
  }
  if (lines.length === 0) return { ok: false, reason: "empty" };
  const moved = new Map(lines.map((line) => [line.lineId, line.quantity]));
  const keepsRemaining = order.lines.some(
    (line) => line.quantity - (moved.get(line.id) ?? 0) > 0,
  );
  if (!keepsRemaining) return { ok: false, reason: "noRemaining" };
  return { ok: true, lines };
}

export interface AllocationSkip {
  id: string;
  reference: string;
  reason: string;
}

export interface AllocationSummary {
  allocated: number;
  skipped: AllocationSkip[];
}

/** Folds the allocate-batch response into the counters the result alert shows. */
export function summarizeAllocation(result: {
  allocated: readonly unknown[];
  skipped: readonly AllocationSkip[];
}): AllocationSummary {
  return { allocated: result.allocated.length, skipped: [...result.skipped] };
}

export interface BatchOutcome {
  id: string;
  reference: string;
  ok: boolean;
  code?: string;
  message?: string;
}

export interface BatchSummary {
  total: number;
  succeeded: number;
  failed: number;
  failures: BatchOutcome[];
}

/**
 * Batch actions call the single-order endpoints one by one, so the UI has to
 * aggregate the per-order results instead of relying on one response.
 */
export function summarizeBatch(outcomes: readonly BatchOutcome[]): BatchSummary {
  const failures = outcomes.filter((outcome) => !outcome.ok);
  return {
    total: outcomes.length,
    succeeded: outcomes.length - failures.length,
    failed: failures.length,
    failures,
  };
}

/** Error code of an API failure, if the server returned one. */
export function errorCodeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}

/**
 * Permission failures need a localized "no permission" block instead of the raw
 * server message, and pages must not fall back to an empty data table.
 */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.code === "FORBIDDEN";
}

export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function pageCount(total: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Keeps the requested page inside the pages the server reported. */
export function clampPage(page: number, total: number, pageSize: number): number {
  return Math.min(Math.max(1, page), pageCount(total, pageSize));
}

/** Filters the orders list accepts; mirrors the query parameters of the API. */
export interface OrdersFilterState {
  status: OrderStatus | "";
  customerId: string;
  q: string;
}

/** Matches the maximum length of the `q` query parameter. */
export const MAX_SEARCH_LENGTH = 200;

export function normalizeSearchTerm(value: string): string {
  return value.trim().slice(0, MAX_SEARCH_LENGTH);
}

/** Builds the list query, dropping empty filters so the URL stays clean. */
export function toOrdersListQuery(
  filters: OrdersFilterState,
  page: number,
  pageSize: number,
): { status?: string; q?: string; customerId?: string; page: number; pageSize: number } {
  const q = normalizeSearchTerm(filters.q);
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(q ? { q } : {}),
    ...(filters.customerId ? { customerId: filters.customerId } : {}),
    page,
    pageSize,
  };
}

export function hasActiveFilters(filters: OrdersFilterState): boolean {
  return Boolean(filters.status || filters.customerId || normalizeSearchTerm(filters.q));
}
