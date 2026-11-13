export interface TaxRateLike {
  id: string;
  country: string | null;
  region: string | null;
  rateBp: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
  createdAt: string;
}

export interface TaxSelector {
  taxRateId?: string;
  country?: string;
  region?: string;
  /** Inclusive date used for the effective window. */
  asOf: string;
}

export interface TaxBreakdown {
  taxAmount: number;
  netAmount: number;
  grossAmount: number;
}

function matches(rate: TaxRateLike, selector: TaxSelector): boolean {
  if (!rate.active) return false;
  if (rate.effectiveFrom > selector.asOf) return false;
  if (rate.effectiveTo !== null && rate.effectiveTo < selector.asOf) return false;
  if (selector.taxRateId !== undefined) return rate.id === selector.taxRateId;
  // A null country/region is a global rate; a set one must equal the selector,
  // so an unspecified selector only reaches fully global rates.
  if (rate.country !== null && rate.country !== selector.country) return false;
  if (rate.region !== null && rate.region !== selector.region) return false;
  return true;
}

function specificity(rate: TaxRateLike): number {
  return (rate.country !== null ? 1 : 0) + (rate.region !== null ? 1 : 0);
}

/**
 * Pick the most specific active rate effective on `asOf`: region+country beats
 * country alone, which beats a global rate. Newer effective dates and then the
 * newest record break ties. An explicit `taxRateId` bypasses specificity.
 */
export function selectTaxRate<T extends TaxRateLike>(
  rates: readonly T[],
  selector: TaxSelector,
): T | null {
  const matching = rates.filter((rate) => matches(rate, selector));
  matching.sort(
    (a, b) =>
      specificity(b) - specificity(a) ||
      b.effectiveFrom.localeCompare(a.effectiveFrom) ||
      b.createdAt.localeCompare(a.createdAt) ||
      a.id.localeCompare(b.id),
  );
  return matching[0] ?? null;
}

/**
 * Calculate tax from an integer minor-unit amount. `rateBp` is basis points
 * (1300 = 13%). Exclusive amounts are net; inclusive amounts are gross. All
 * rounding is half-up (commercial rounding) to a whole minor unit.
 */
export function computeTax(amount: number, rateBp: number, inclusive: boolean): TaxBreakdown {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new RangeError("amount must be a non-negative integer");
  }
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) {
    throw new RangeError("rateBp must be an integer between 0 and 10000");
  }

  if (inclusive) {
    const netAmount = Math.round((amount * 10000) / (10000 + rateBp));
    return { taxAmount: amount - netAmount, netAmount, grossAmount: amount };
  }

  const taxAmount = Math.round((amount * rateBp) / 10000);
  return { taxAmount, netAmount: amount, grossAmount: amount + taxAmount };
}
