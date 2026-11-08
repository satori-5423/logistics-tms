/**
 * Lot selection policies for stock allocation.
 *
 * The strategy is configured per tenant, optionally overridden per warehouse, in
 * `inbound.allocation_policy` (see `allocation-policy-settings.ts`):
 *
 * - FEFO (default): earliest expiry first, lots without an expiry date last.
 * - FIFO: earliest receipt first.
 * - LIFO: latest receipt first.
 *
 * Every strategy breaks ties by lot id so the order is fully deterministic. The
 * policy is a pure function so it can be unit tested without a database. The SQL
 * in `StockService.allocate` only locks candidate lots in id order (to keep lock
 * acquisition consistent between transactions); the selection order lives here.
 */

export const ALLOCATION_STRATEGIES = ["FEFO", "FIFO", "LIFO"] as const;
export type AllocationStrategy = (typeof ALLOCATION_STRATEGIES)[number];
export const DEFAULT_ALLOCATION_STRATEGY: AllocationStrategy = "FEFO";

export interface AllocatableLot {
  /** Stock row id (`inbound.stock.id`). */
  id: string;
  /** Receipt timestamp in epoch milliseconds. */
  receivedAt: number;
  /** Expiry date as `YYYY-MM-DD`, or null for lots that never expire. */
  expiryDate: string | null;
  /** Quantity that can still be allocated: on hand minus already allocated. */
  available: number;
}

export interface AllocationPick {
  lotId: string;
  quantity: number;
}

function compareExpiry(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function compareReceipt(a: AllocatableLot, b: AllocatableLot): number {
  if (a.receivedAt === b.receivedAt) return 0;
  return a.receivedAt < b.receivedAt ? -1 : 1;
}

function compareId(a: AllocatableLot, b: AllocatableLot): number {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * FEFO comparator: earliest expiry first (nulls last), then earliest receipt,
 * then lot id as a stable tie-breaker.
 */
export function compareLotsForAllocation(a: AllocatableLot, b: AllocatableLot): number {
  const byExpiry = compareExpiry(a.expiryDate, b.expiryDate);
  if (byExpiry !== 0) return byExpiry;
  const byReceipt = compareReceipt(a, b);
  if (byReceipt !== 0) return byReceipt;
  return compareId(a, b);
}

/** Comparator for the configured strategy. */
export function compareLotsForStrategy(strategy: AllocationStrategy): (a: AllocatableLot, b: AllocatableLot) => number {
  switch (strategy) {
    case "FEFO":
      return compareLotsForAllocation;
    case "FIFO":
      return (a, b) => compareReceipt(a, b) || compareId(a, b);
    case "LIFO":
      return (a, b) => -compareReceipt(a, b) || compareId(a, b);
  }
}

/**
 * Build the allocation plan for one line: how much to take from which lot.
 *
 * The input is not mutated. Lots at or below zero availability are ignored and
 * the plan never exceeds the requested quantity. The caller decides what to do
 * when the plan is short.
 */
export function planAllocation(
  lots: readonly AllocatableLot[],
  requested: number,
  strategy: AllocationStrategy = DEFAULT_ALLOCATION_STRATEGY,
): AllocationPick[] {
  if (!Number.isFinite(requested) || requested <= 0) return [];

  const ordered = [...lots].sort(compareLotsForStrategy(strategy));
  const picks: AllocationPick[] = [];
  let remaining = requested;

  for (const lot of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.floor(lot.available));
    if (take <= 0) continue;
    picks.push({ lotId: lot.id, quantity: take });
    remaining -= take;
  }

  return picks;
}

/** Sum of the quantities in an allocation plan. */
export function allocatedQuantity(picks: readonly AllocationPick[]): number {
  return picks.reduce((total, pick) => total + pick.quantity, 0);
}
