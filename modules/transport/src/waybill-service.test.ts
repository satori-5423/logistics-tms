import { describe, expect, it } from "vitest";
import type { Carrier, CarrierRateQuote } from "@logistics/contracts";
import type { CarrierPolicy } from "./carrier-selection.ts";
import { buildCandidates, mapWaybill } from "./waybill-service.ts";

const defaultCarrier: Carrier = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "SEVEN",
  name: "Seven Logistics",
  serviceLevel: "STANDARD",
  active: true,
};

const specified: CarrierPolicy = {
  strategy: "SPECIFIED",
  preferredCarrierId: "22222222-2222-4222-8222-222222222222",
  preferredCarrierName: "Two Logistics",
};

function quote(overrides: Partial<CarrierRateQuote> & { carrierId: string }): CarrierRateQuote {
  return {
    carrierName: `quoted-${overrides.carrierId}`,
    serviceLevel: "STANDARD",
    transitDays: 3,
    amount: { amount: 5000, currency: "CNY" },
    validFrom: null,
    validTo: null,
    ...overrides,
  };
}

describe("buildCandidates", () => {
  it("uses mdm's default carrier when the caller passes none", () => {
    const candidates = buildCandidates({}, null, defaultCarrier);
    expect(candidates).toEqual([
      expect.objectContaining({ carrierId: defaultCarrier.id, carrierName: "Seven Logistics", origin: "DEFAULT" }),
    ]);
  });

  it("deduplicates the caller carrier and the default carrier", () => {
    const candidates = buildCandidates({ carrierId: defaultCarrier.id }, null, defaultCarrier);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ carrierId: defaultCarrier.id, origin: "CALLER", carrierName: "Seven Logistics" });
  });

  it("includes the carrier configured in the policy", () => {
    const candidates = buildCandidates({}, specified, defaultCarrier);
    expect(candidates.map((c) => c.origin)).toEqual(["POLICY", "DEFAULT"]);
    expect(candidates[0]).toMatchObject({ carrierId: specified.preferredCarrierId, carrierName: "Two Logistics" });
  });

  it("keeps a caller supplied name when it differs from the default carrier", () => {
    const candidates = buildCandidates({ carrierId: "33333333-3333-4333-8333-333333333333", carrierName: "Three" }, null, defaultCarrier);
    expect(candidates[0]).toMatchObject({ carrierName: "Three", origin: "CALLER" });
  });

  it("adds rate quotes with their price and transit time", () => {
    const candidates = buildCandidates({}, null, defaultCarrier, [
      quote({ carrierId: "quote-1", transitDays: 2, amount: { amount: 8000, currency: "CNY" } }),
    ]);
    const quoted = candidates.find((c) => c.carrierId === "quote-1");
    expect(quoted).toMatchObject({
      carrierName: "quoted-quote-1",
      transitDays: 2,
      amountMinor: 8000,
      currency: "CNY",
      origin: "RATE",
    });
    // The default carrier is still a fallback, quoted or not.
    expect(candidates.map((c) => c.origin)).toEqual(["RATE", "DEFAULT"]);
  });

  it("deduplicates a quoted default carrier and keeps the quote facts", () => {
    const candidates = buildCandidates({}, null, defaultCarrier, [
      quote({ carrierId: defaultCarrier.id, transitDays: 1, amount: { amount: 6500, currency: "CNY" } }),
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      carrierId: defaultCarrier.id,
      origin: "RATE",
      transitDays: 1,
      amountMinor: 6500,
    });
  });

  it("enriches a caller carrier that also has a quote", () => {
    const candidates = buildCandidates({ carrierId: "caller-1", carrierName: "Caller" }, null, defaultCarrier, [
      quote({ carrierId: "caller-1", transitDays: 5, amount: { amount: 9900, currency: "CNY" } }),
    ]);
    expect(candidates[0]).toMatchObject({
      carrierId: "caller-1",
      carrierName: "quoted-caller-1",
      transitDays: 5,
      amountMinor: 9900,
      origin: "RATE",
    });
  });
});

describe("mapWaybill", () => {
  const row = {
    id: "44444444-4444-4444-8444-444444444444",
    tenant_id: "55555555-5555-4555-8555-555555555555",
    waybill_no: "WB-2026-000001",
    order_id: "66666666-6666-4666-8666-666666666666",
    customer_id: "77777777-7777-4777-8777-777777777777",
    carrier_id: "88888888-8888-4888-8888-888888888888",
    carrier_name: "Seven Logistics",
    status: "CREATED" as const,
    origin_city: "Shanghai",
    destination_city: "Beijing",
    estimated_delivery: new Date(2026, 11, 10),
    created_at: new Date("2026-12-01T08:00:00.000Z"),
    selection_strategy: "CALLER",
    selection_reason: "no carrier policy configured",
    dangerous_goods: false,
  };

  it("keeps the calendar day of a postgres date column", () => {
    // postgres returns `date` as local midnight; formatting it as UTC would
    // move the delivery day in any non-UTC timezone.
    expect(mapWaybill(row).estimatedDelivery).toBe("2026-12-10");
  });

  it("keeps date strings untouched", () => {
    expect(mapWaybill({ ...row, estimated_delivery: "2026-12-31" }).estimatedDelivery).toBe("2026-12-31");
  });

  it("always returns the dangerous goods flag as a boolean", () => {
    expect(mapWaybill(row).dangerousGoods).toBe(false);
    expect(mapWaybill({ ...row, dangerous_goods: true }).dangerousGoods).toBe(true);
    // Rows from mocked or older queries may omit the column entirely.
    const legacy = { ...row } as Partial<typeof row>;
    delete legacy.dangerous_goods;
    expect(mapWaybill(legacy as typeof row).dangerousGoods).toBe(false);
  });
});
