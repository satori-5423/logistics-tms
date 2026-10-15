import { RateBasisSchema } from "@logistics/contracts";
import type { FreightQuote, RateBasis, RateCard, RateRule, ShipmentMetrics } from "@logistics/contracts";

/**
 * Pure freight pricing engine.
 *
 * The engine takes a snapshot of the applicable rate cards and the shipment
 * metrics, then returns a quote with full rule traceability or null when no
 * rule matches. Repository, HTTP routes and the shipment.delivered handler are
 * the only persistence/wiring layers.
 */

/** A rate card plus its rules, grouped for matching. */
export interface RateCardWithRules extends RateCard {
  rules: RateRule[];
}

export interface QuoteRequest {
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  metrics: ShipmentMetrics;
  /** ISO date (YYYY-MM-DD) used for effective-date matching. */
  asOf: string;
}

interface Candidate {
  card: RateCardWithRules;
  rule: RateRule;
  customerSpecific: number;
  routeSpecificity: number;
}

export function isRateBasis(value: string): value is RateBasis {
  return RateBasisSchema.safeParse(value).success;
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
export function quoteFreight(
  cards: readonly RateCardWithRules[],
  request: QuoteRequest,
): FreightQuote | null {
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

  const unitPrice = Math.max(0, Math.trunc(rule.unitPrice.amount));
  const minimumCharge = Math.max(0, Math.trunc(rule.minimumCharge.amount));
  const currency = rule.unitPrice.currency;
  const quantity = billableQuantity(rule.basis, request.metrics);
  const computed = Math.round(unitPrice * quantity);
  const minimumApplied = computed < minimumCharge;

  return {
    rateCardId: winner.card.id,
    rateRuleId: rule.id,
    basis: rule.basis,
    billableQuantity: quantity,
    unitPrice: { amount: unitPrice, currency },
    computedAmount: { amount: computed, currency },
    minimumApplied,
    amount: { amount: minimumApplied ? minimumCharge : computed, currency },
  };
}
