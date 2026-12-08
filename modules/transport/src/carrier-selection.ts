import { z } from "zod";

/**
 * Carrier selection is transport's own business rule: mdm/rate providers only
 * supply facts (lane, transit time, price) and transport decides which carrier
 * to use. Keeping the decision pure makes every strategy unit-testable without
 * a database.
 *
 * Rate quotes are not wired yet: `MdmPort` has no rate query, tracked as
 * contract issue #36. Until that lands, candidates carry `null` for
 * `transitDays`/`amountMinor` and the strategies fall back deterministically.
 */
export const CARRIER_SELECTION_STRATEGIES = ["LOWEST_PRICE", "FASTEST", "SPECIFIED"] as const;
export type CarrierSelectionStrategy = (typeof CARRIER_SELECTION_STRATEGIES)[number];

/** Recorded when no policy exists and the caller passed a carrier. */
export const CALLER_SELECTION_STRATEGY = "CALLER";
/** Recorded when no policy exists and mdm's default carrier was used. */
export const DEFAULT_SELECTION_STRATEGY = "DEFAULT";

export const CarrierPolicyInputSchema = z
  .object({
    strategy: z.enum(CARRIER_SELECTION_STRATEGIES),
    preferredCarrierId: z.string().uuid().nullish(),
    preferredCarrierName: z.string().trim().min(1).max(200).nullish(),
  })
  .superRefine((value, ctx) => {
    if (value.strategy !== "SPECIFIED") return;
    if (!value.preferredCarrierId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["preferredCarrierId"],
        message: "preferredCarrierId is required when strategy is SPECIFIED",
      });
    }
    if (!value.preferredCarrierName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["preferredCarrierName"],
        message: "preferredCarrierName is required when strategy is SPECIFIED",
      });
    }
  });
export type CarrierPolicyInput = z.infer<typeof CarrierPolicyInputSchema>;

/** Tenant level configuration. Absent means "keep the historical behaviour". */
export interface CarrierPolicy {
  strategy: CarrierSelectionStrategy;
  preferredCarrierId: string | null;
  preferredCarrierName: string | null;
}

/**
 * One possible carrier for a lane. `origin` tells where the candidate came
 * from so that fallback reasons stay readable. `transitDays` and `amountMinor`
 * are unknown (`null`) until rate data is available.
 */
export interface CarrierCandidate {
  carrierId: string;
  carrierName: string;
  serviceLevel: string | null;
  transitDays: number | null;
  amountMinor: number | null;
  currency: string | null;
  origin: "CALLER" | "POLICY" | "DEFAULT" | "RATE";
}

export interface CarrierSelectionInput {
  policy: CarrierPolicy | null;
  requestedCarrierId: string | null;
  candidates: CarrierCandidate[];
}

export interface CarrierSelection {
  carrierId: string;
  carrierName: string;
  /** Strategy label stored on the waybill: policy strategy, CALLER or DEFAULT. */
  strategy: string;
  /** Human readable evidence for the choice, stored on the waybill. */
  reason: string;
  transitDays: number | null;
}

function byCarrierId(a: CarrierCandidate, b: CarrierCandidate): number {
  return a.carrierId.localeCompare(b.carrierId);
}

function compareTransit(a: CarrierCandidate, b: CarrierCandidate): number {
  if (a.transitDays === b.transitDays) return 0;
  if (a.transitDays === null) return 1;
  if (b.transitDays === null) return -1;
  return a.transitDays - b.transitDays;
}

function compareAmount(a: CarrierCandidate, b: CarrierCandidate): number {
  if (a.amountMinor === b.amountMinor) return 0;
  if (a.amountMinor === null) return 1;
  if (b.amountMinor === null) return -1;
  return a.amountMinor - b.amountMinor;
}

function chosen(candidate: CarrierCandidate, strategy: string, reason: string): CarrierSelection {
  return {
    carrierId: candidate.carrierId,
    carrierName: candidate.carrierName,
    strategy,
    reason,
    transitDays: candidate.transitDays,
  };
}

function moneyShort(candidate: CarrierCandidate): string {
  return `${candidate.amountMinor} ${candidate.currency ?? ""}`.trim();
}

/**
 * Cheapest candidate. Amounts are only comparable inside one currency, so the
 * currency used by most quotes wins (ties broken by currency code) and quotes
 * in other currencies are ignored and counted in the reason.
 */
function cheapest(candidates: CarrierCandidate[]): CarrierCandidate | null {
  const priced = candidates.filter((c) => c.amountMinor !== null && c.currency !== null);
  if (!priced.length) return null;
  const counts = new Map<string, number>();
  for (const entry of priced) {
    const currency = entry.currency!;
    counts.set(currency, (counts.get(currency) ?? 0) + 1);
  }
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
  const inCurrency = priced.filter((c) => c.currency === currency);
  inCurrency.sort((a, b) => compareAmount(a, b) || compareTransit(a, b) || byCarrierId(a, b));
  return inCurrency[0] ?? null;
}

function fastest(candidates: CarrierCandidate[]): CarrierCandidate | null {
  const timed = candidates.filter((c) => c.transitDays !== null);
  if (!timed.length) return null;
  const ordered = [...timed].sort((a, b) => compareTransit(a, b) || compareAmount(a, b) || byCarrierId(a, b));
  return ordered[0] ?? null;
}

function fallback(
  strategy: string,
  cause: string,
  requested: CarrierCandidate | null,
  candidates: CarrierCandidate[],
): CarrierSelection | null {
  if (requested) {
    return chosen(requested, strategy, `${strategy}: ${cause}; kept carrier ${requested.carrierId} from the request`);
  }
  const def = candidates.find((c) => c.origin === "DEFAULT") ?? candidates[0];
  if (!def) return null;
  return chosen(def, strategy, `${strategy}: ${cause}; fell back to carrier ${def.carrierId}`);
}

/**
 * Resolves the carrier for a waybill without touching the database.
 * Returns null when no candidate can be resolved at all; the caller turns that
 * into an UNPROCESSABLE error.
 */
export function selectCarrier(input: CarrierSelectionInput): CarrierSelection | null {
  const { policy, requestedCarrierId, candidates } = input;
  const requested = requestedCarrierId
    ? (candidates.find((c) => c.carrierId === requestedCarrierId) ?? null)
    : null;

  if (policy?.strategy === "SPECIFIED") {
    const targetId = requestedCarrierId ?? policy.preferredCarrierId;
    const target = targetId ? (candidates.find((c) => c.carrierId === targetId) ?? null) : null;
    if (target) {
      const reason = requestedCarrierId
        ? `SPECIFIED: carrier ${target.carrierId} requested by the caller`
        : `SPECIFIED: carrier policy points at ${target.carrierId}`;
      return chosen(target, "SPECIFIED", reason);
    }
    return fallback("SPECIFIED", `configured carrier ${String(targetId)} is not available`, requested, candidates);
  }

  if (policy?.strategy === "LOWEST_PRICE") {
    const winner = cheapest(candidates);
    if (winner) {
      const sameCurrency = candidates.filter((c) => c.amountMinor !== null && c.currency === winner.currency);
      const ignored = candidates.filter((c) => c.amountMinor !== null && c.currency !== winner.currency).length;
      const suffix = ignored ? `; ignored ${ignored} quote(s) in other currencies` : "";
      return chosen(
        winner,
        "LOWEST_PRICE",
        `LOWEST_PRICE: ${moneyShort(winner)} on ${winner.carrierName} is the cheapest of ${sameCurrency.length} quote(s)${suffix}`,
      );
    }
    return fallback("LOWEST_PRICE", "no rate quote for this lane", requested, candidates);
  }

  if (policy?.strategy === "FASTEST") {
    const winner = fastest(candidates);
    if (winner) {
      return chosen(
        winner,
        "FASTEST",
        `FASTEST: ${winner.carrierName} delivers in ${winner.transitDays} day(s)`,
      );
    }
    return fallback("FASTEST", "no transit time for this lane", requested, candidates);
  }

  if (requested) {
    return chosen(requested, CALLER_SELECTION_STRATEGY, "no carrier policy configured; carrier came from the request");
  }
  const def = candidates.find((c) => c.origin === "DEFAULT") ?? candidates[0];
  if (!def) return null;
  return chosen(def, DEFAULT_SELECTION_STRATEGY, "no carrier policy configured; first active carrier used");
}
