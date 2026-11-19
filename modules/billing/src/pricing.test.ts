import type { Money, RateRule, ShipmentMetrics } from "@logistics/contracts";
import { describe, expect, it } from "vitest";
import {
  billableQuantity,
  quoteFreight,
  type QuoteRequest,
  type RateCardWithRules,
} from "./pricing.ts";

const CREATED_AT = "2026-12-09T00:00:00.000Z";

function money(amount: number, currency = "CNY"): Money {
  return { amount, currency };
}

function makeRule(overrides: Partial<RateRule> = {}): RateRule {
  return {
    id: "rule-1",
    rateCardId: "card-1",
    name: "Default weight",
    priority: 0,
    originCity: null,
    destinationCity: null,
    basis: "WEIGHT",
    unitPrice: money(1000),
    minimumCharge: money(0),
    active: true,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

function makeCard(overrides: Partial<RateCardWithRules> = {}): RateCardWithRules {
  const id = overrides.id ?? "card-1";
  return {
    id,
    name: "Default card",
    customerId: null,
    active: true,
    version: 1,
    status: "ACTIVE",
    effectiveFrom: null,
    effectiveTo: null,
    createdAt: CREATED_AT,
    rules: [makeRule({ rateCardId: id, id: `${id}-rule` })],
    ...overrides,
  };
}

function makeRequest(overrides: Partial<QuoteRequest> = {}): QuoteRequest {
  return {
    customerId: "customer-1",
    originCity: "Shanghai",
    destinationCity: "Beijing",
    metrics: { weightKg: 10, volumeM3: 1, pieces: 2 },
    asOf: "2026-12-09",
    ...overrides,
  };
}

describe("billableQuantity", () => {
  it("uses the rule basis and keeps weight/volume precision", () => {
    const metrics: ShipmentMetrics = { weightKg: 10.25, volumeM3: 0.125, pieces: 4 };
    expect(billableQuantity("WEIGHT", metrics)).toBe(10.25);
    expect(billableQuantity("VOLUME", metrics)).toBe(0.125);
    expect(billableQuantity("PIECE", metrics)).toBe(4);
    expect(billableQuantity("FLAT", metrics)).toBe(1);
  });

  it("clamps invalid and negative metrics to zero", () => {
    expect(billableQuantity("WEIGHT", { weightKg: -1, volumeM3: 0, pieces: 0 })).toBe(0);
    expect(billableQuantity("VOLUME", { weightKg: 0, volumeM3: Number.NaN, pieces: 0 })).toBe(0);
  });
});

describe("quoteFreight", () => {
  it("bills by weight and keeps the pricing snapshot", () => {
    const card = makeCard({
      rules: [makeRule({ id: "weight", basis: "WEIGHT", unitPrice: money(1500) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 10.5, volumeM3: 0, pieces: 0 } }),
    );

    expect(quote).toEqual({
      rateCardId: card.id,
      rateRuleId: "weight",
      basis: "WEIGHT",
      billableQuantity: 10.5,
      unitPrice: money(1500),
      computedAmount: money(15750),
      minimumApplied: false,
      amount: money(15750),
    });
  });

  it("bills by volume", () => {
    const card = makeCard({
      rules: [makeRule({ basis: "VOLUME", unitPrice: money(8000) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 0, volumeM3: 0.25, pieces: 0 } }),
    );
    expect(quote?.billableQuantity).toBe(0.25);
    expect(quote?.amount.amount).toBe(2000);
  });

  it("bills by piece", () => {
    const card = makeCard({ rules: [makeRule({ basis: "PIECE", unitPrice: money(500) })] });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 0, volumeM3: 0, pieces: 3 } }),
    );
    expect(quote?.billableQuantity).toBe(3);
    expect(quote?.amount.amount).toBe(1500);
  });

  it("uses the flat fee regardless of metrics", () => {
    const card = makeCard({ rules: [makeRule({ basis: "FLAT", unitPrice: money(5000) })] });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 999, volumeM3: 9, pieces: 99 } }),
    );
    expect(quote?.billableQuantity).toBe(1);
    expect(quote?.amount.amount).toBe(5000);
  });

  it("applies the minimum charge when the computed amount is lower", () => {
    const card = makeCard({
      rules: [makeRule({ basis: "PIECE", unitPrice: money(100), minimumCharge: money(1000) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 0, volumeM3: 0, pieces: 2 } }),
    );

    expect(quote?.computedAmount.amount).toBe(200);
    expect(quote?.minimumApplied).toBe(true);
    expect(quote?.amount.amount).toBe(1000);
  });

  it("does not apply the minimum charge at or above the threshold", () => {
    const card = makeCard({
      rules: [makeRule({ basis: "PIECE", unitPrice: money(100), minimumCharge: money(1000) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 0, volumeM3: 0, pieces: 10 } }),
    );
    expect(quote?.minimumApplied).toBe(false);
    expect(quote?.amount.amount).toBe(1000);
  });

  it("rounds fractional minor units to the nearest integer", () => {
    const card = makeCard({
      rules: [makeRule({ basis: "WEIGHT", unitPrice: money(1001) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: 1.5, volumeM3: 0, pieces: 0 } }),
    );
    expect(quote?.computedAmount.amount).toBe(1502);
  });

  it("returns null when no active rule matches", () => {
    expect(quoteFreight([], makeRequest())).toBeNull();
    expect(quoteFreight([makeCard({ active: false })], makeRequest())).toBeNull();
    expect(
      quoteFreight([makeCard({ rules: [makeRule({ active: false })] })], makeRequest()),
    ).toBeNull();
    expect(
      quoteFreight([makeCard({ customerId: "another-customer" })], makeRequest()),
    ).toBeNull();
  });

  it("prefers a customer-specific card over the tenant default", () => {
    const generic = makeCard({
      id: "generic",
      rules: [makeRule({ id: "generic-rule", unitPrice: money(100), priority: 99 })],
    });
    const specific = makeCard({
      id: "specific",
      customerId: "customer-1",
      rules: [makeRule({ id: "specific-rule", unitPrice: money(200) })],
    });

    const quote = quoteFreight([generic, specific], makeRequest());
    expect(quote?.rateCardId).toBe("specific");
    expect(quote?.amount.amount).toBe(2000);
  });

  it("prefers the more specific route within a card", () => {
    const card = makeCard({
      rules: [
        makeRule({ id: "generic", priority: 99, unitPrice: money(100) }),
        makeRule({
          id: "route",
          originCity: "Shanghai",
          destinationCity: "Beijing",
          priority: 0,
          unitPrice: money(200),
        }),
      ],
    });

    const quote = quoteFreight([card], makeRequest());
    expect(quote?.rateRuleId).toBe("route");
    expect(quote?.amount.amount).toBe(2000);
  });

  it("breaks ties with priority", () => {
    const card = makeCard({
      rules: [
        makeRule({ id: "low", priority: 1, unitPrice: money(100) }),
        makeRule({ id: "high", priority: 5, unitPrice: money(200) }),
      ],
    });
    expect(quoteFreight([card], makeRequest())?.rateRuleId).toBe("high");
  });

  it("matches cities case-insensitively and ignores surrounding spaces", () => {
    const card = makeCard({
      rules: [makeRule({ originCity: "  shanghai ", destinationCity: "BEIJING" })],
    });
    expect(quoteFreight([card], makeRequest())?.rateRuleId).toBe("rule-1");
  });

  it("does not match a route-specific rule for a different city", () => {
    const card = makeCard({
      rules: [makeRule({ destinationCity: "Guangzhou" })],
    });
    expect(quoteFreight([card], makeRequest())).toBeNull();
  });

  it("treats effective dates as inclusive", () => {
    const card = makeCard({ effectiveFrom: "2026-12-01", effectiveTo: "2026-12-09" });
    expect(quoteFreight([card], makeRequest({ asOf: "2026-12-01" }))).not.toBeNull();
    expect(quoteFreight([card], makeRequest({ asOf: "2026-12-09" }))).not.toBeNull();
    expect(quoteFreight([card], makeRequest({ asOf: "2026-12-10" }))).toBeNull();
    expect(quoteFreight([card], makeRequest({ asOf: "2026-11-30" }))).toBeNull();
  });

  it("bills zero quantity and applies the minimum for missing metrics", () => {
    const card = makeCard({
      rules: [makeRule({ basis: "WEIGHT", unitPrice: money(1500), minimumCharge: money(5000) })],
    });
    const quote = quoteFreight(
      [card],
      makeRequest({ metrics: { weightKg: -3, volumeM3: 0, pieces: 0 } }),
    );
    expect(quote?.billableQuantity).toBe(0);
    expect(quote?.amount.amount).toBe(5000);
    expect(quote?.minimumApplied).toBe(true);
  });
});
