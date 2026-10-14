/**
 * Pure freight pricing engine.
 *
 * The engine has no database or contract dependency on purpose: it takes a
 * snapshot of the applicable rate cards and the shipment metrics, and returns
 * either a quote with full rule traceability or null when nothing matches.
 * HTTP routes and the shipment.delivered handler are wired once the additive
 * contract from issue #39 is available.
 */

export const RATE_BASES = ["WEIGHT", "VOLUME", "PIECE", "FLAT"] as const;
export type RateBasis = (typeof RATE_BASES)[number];

export function isRateBasis(value: string): value is RateBasis {
  return (RATE_BASES as readonly string[]).includes(value);
}

export interface RateRule {
  id: string;
  rateCardId: string;
  name: string;
  /** Higher wins when customer and route specificity are equal. */
  priority: number;
  /** null means "any origin". */
  originCity: string | null;
  /** null means "any destination". */
  destinationCity: string | null;
  basis: RateBasis;
  /** Minor units per billable unit (kg, m3, piece, or a flat fee). */
  unitPrice: number;
  currency: string;
  /** Minor units. Applied when the computed amount is lower. */
  minimumCharge: number;
  active: boolean;
}

export interface RateCard {
  id: string;
  name: string;
  /** null means the tenant-default card. */
  customerId: string | null;
  active: boolean;
  /** ISO date (YYYY-MM-DD), inclusive. */
  effectiveFrom: string | null;
  /** ISO date (YYYY-MM-DD), inclusive. */
  effectiveTo: string | null;
  rules: RateRule[];
}

export interface ShipmentMetrics {
  weightKg: number;
  volumeM3: number;
  pieces: number;
}

export interface QuoteRequest {
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  metrics: ShipmentMetrics;
  /** ISO date (YYYY-MM-DD) used for effective-date matching. */
  asOf: string;
}

export interface FreightQuote {
  rateCardId: string;
  rateRuleId: string;
  basis: RateBasis;
  billableQuantity: number;
  unitPrice: number;
  currency: string;
  /** Amount before the minimum charge is applied, in minor units. */
  computedAmount: number;
  minimumApplied: boolean;
  /** Final amount in minor units. */
  amount: number;
}

interface Candidate {
  card: RateCard;
  rule: RateRule;
  customerSpecific: number;
  routeSpecificity: number;
}

function normalizedCity(value: string | null): string | null {
  const trimmed = value?.trim().toLowerCase();
  return trimmed ? trimmed : null;
}

function cityMatches(ruleCity: string | null, shipmentCity: string | null): boolean {
  if (ruleCity === null) return true;
  const expected = normalizedCity(ruleCity);
  if (expected === null) return true;
  return expected === normalizedCity(shipmentCity);
}

function dateInRange(asOf: string, from: string | null, to: string | null): boolean {
  if (from !== null && asOf < from) return false;
  if (to !== null && asOf > to) return false;
  return true;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.customerSpecific !== b.customerSpecific) return b.customerSpecific - a.customerSpecific;
  if (a.routeSpecificity !== b.routeSpecificity) return b.routeSpecificity - a.routeSpecificity;
  if (a.rule.priority !== b.rule.priority) return b.rule.priority - a.rule.priority;
  if (a.card.id !== b.card.id) return a.card.id < b.card.id ? -1 : 1;
  if (a.rule.id !== b.rule.id) return a.rule.id < b.rule.id ? -1 : 1;
  return 0;
}

function safeMetric(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Convert shipment metrics to the quantity the rule bills on. Pieces are
 * whole units; weight and volume keep their decimal precision.
 */
export function billableQuantity(basis: RateBasis, metrics: ShipmentMetrics): number {
  switch (basis) {
    case "WEIGHT":
      return safeMetric(metrics.weightKg);
    case "VOLUME":
      return safeMetric(metrics.volumeM3);
    case "PIECE":
      return Math.trunc(safeMetric(metrics.pieces));
    case "FLAT":
      return 1;
  }
}

/**
 * Match the most specific active rule for the shipment and calculate the
 * freight amount. Precedence:
 *
 * 1. customer-specific card before the tenant-default card,
 * 2. more matched route dimensions (origin/destination) before fewer,
 * 3. higher rule priority,
 * 4. stable card/rule id ordering for deterministic results.
 *
 * Returns null when no active card and rule combination matches.
 */
export function quoteFreight(cards: readonly RateCard[], request: QuoteRequest): FreightQuote | null {
  const candidates: Candidate[] = [];

  for (const card of cards) {
    if (!card.active) continue;
    if (card.customerId !== null && card.customerId !== request.customerId) continue;
    if (!dateInRange(request.asOf, card.effectiveFrom, card.effectiveTo)) continue;

    for (const rule of card.rules) {
      if (!rule.active) continue;
      if (!cityMatches(rule.originCity, request.originCity)) continue;
      if (!cityMatches(rule.destinationCity, request.destinationCity)) continue;
      candidates.push({
        card,
        rule,
        customerSpecific: card.customerId === null ? 0 : 1,
        routeSpecificity:
          (rule.originCity === null ? 0 : 1) + (rule.destinationCity === null ? 0 : 1),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort(compareCandidates);
  const winner = candidates[0]!;
  const { rule } = winner;

  const unitPrice = Math.max(0, Math.trunc(rule.unitPrice));
  const minimumCharge = Math.max(0, Math.trunc(rule.minimumCharge));
  const quantity = billableQuantity(rule.basis, request.metrics);
  const computedAmount = Math.round(unitPrice * quantity);
  const minimumApplied = computedAmount < minimumCharge;

  return {
    rateCardId: winner.card.id,
    rateRuleId: rule.id,
    basis: rule.basis,
    billableQuantity: quantity,
    unitPrice,
    currency: rule.currency,
    computedAmount,
    minimumApplied,
    amount: minimumApplied ? minimumCharge : computedAmount,
  };
}
