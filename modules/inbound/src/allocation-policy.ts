/**
 * Lot selection policy for stock allocation.
 *
 * When an order line does not name a batch, stock is consumed first-expired,
 * first-out (FEFO): the lot with the earliest expiry date is used first and
 * lots without an expiry date come last. Ties are broken by the receipt time
 * (FIFO) and finally by lot id, so the order is fully deterministic.
 *
 * The policy is a pure function so it can be unit tested without a database.
 * The SQL in `StockService.allocate` only locks candidate lots in id order (to
 * keep lock acquisition consistent between transactions); the selection order
 * itself lives here.
 */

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

/**
 * FEFO comparator: earliest expiry first (nulls last), then earliest receipt,
 * then lot id as a stable tie-breaker.
 */
export function compareLotsForAllocation(a: AllocatableLot, b: AllocatableLot): number {
  const byExpiry = compareExpiry(a.expiryDate, b.expiryDate);
  if (byExpiry !== 0) return byExpiry;
  if (a.receivedAt !== b.receivedAt) return a.receivedAt - b.receivedAt;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Build the allocation plan for one line: how much to take from which lot.
 *
 * The input is not mutated. Lots at or below zero availability are ignored and
 * the plan never exceeds the requested quantity. The caller decides what to do
 * when the plan is short.
 */
export function planAllocation(lots: readonly AllocatableLot[], requested: number): AllocationPick[] {
  if (!Number.isFinite(requested) || requested <= 0) return [];

  const ordered = [...lots].sort(compareLotsForAllocation);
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
