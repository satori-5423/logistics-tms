import { describe, expect, it } from "vitest";
import type { CarrierCandidate, CarrierPolicy } from "./carrier-selection.ts";
import { CarrierPolicyInputSchema, selectCarrier } from "./carrier-selection.ts";

function candidate(overrides: Partial<CarrierCandidate> & { carrierId: string }): CarrierCandidate {
  return {
    carrierName: `carrier-${overrides.carrierId}`,
    serviceLevel: "STANDARD",
    transitDays: null,
    amountMinor: null,
    currency: null,
    origin: "RATE",
    ...overrides,
  };
}

function policy(overrides: Partial<CarrierPolicy>): CarrierPolicy {
  return {
    strategy: "LOWEST_PRICE",
    preferredCarrierId: null,
    preferredCarrierName: null,
    ...overrides,
  };
}

describe("selectCarrier without a policy", () => {
  it("keeps the carrier requested by the caller", () => {
    const selection = selectCarrier({
      policy: null,
      requestedCarrierId: "c-1",
      candidates: [candidate({ carrierId: "c-1", origin: "CALLER" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-1", strategy: "CALLER" });
    expect(selection?.reason).toContain("no carrier policy");
  });

  it("falls back to mdm's default carrier", () => {
    const selection = selectCarrier({
      policy: null,
      requestedCarrierId: null,
      candidates: [candidate({ carrierId: "c-9", origin: "DEFAULT" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-9", strategy: "DEFAULT" });
  });

  it("returns null when no candidate exists", () => {
    expect(selectCarrier({ policy: null, requestedCarrierId: null, candidates: [] })).toBeNull();
  });
});

describe("LOWEST_PRICE", () => {
  it("picks the cheapest quote and records the amount", () => {
    const selection = selectCarrier({
      policy: policy({}),
      requestedCarrierId: null,
      candidates: [
        candidate({ carrierId: "c-1", amountMinor: 52000, currency: "CNY", transitDays: 2 }),
        candidate({ carrierId: "c-2", amountMinor: 41000, currency: "CNY", transitDays: 4 }),
        candidate({ carrierId: "c-3", amountMinor: 48000, currency: "CNY", transitDays: 3 }),
      ],
    });
    expect(selection).toMatchObject({ carrierId: "c-2", strategy: "LOWEST_PRICE", transitDays: 4 });
    expect(selection?.reason).toContain("41000 CNY");
    expect(selection?.reason).toContain("cheapest of 3");
  });

  it("breaks price ties with the shorter transit time", () => {
    const selection = selectCarrier({
      policy: policy({}),
      requestedCarrierId: null,
      candidates: [
        candidate({ carrierId: "c-1", amountMinor: 41000, currency: "CNY", transitDays: 5 }),
        candidate({ carrierId: "c-2", amountMinor: 41000, currency: "CNY", transitDays: 2 }),
      ],
    });
    expect(selection?.carrierId).toBe("c-2");
  });

  it("does not compare amounts across currencies", () => {
    const selection = selectCarrier({
      policy: policy({}),
      requestedCarrierId: null,
      candidates: [
        candidate({ carrierId: "a-usd", amountMinor: 5000, currency: "USD" }),
        candidate({ carrierId: "b-cny", amountMinor: 90000, currency: "CNY" }),
        candidate({ carrierId: "c-cny", amountMinor: 80000, currency: "CNY" }),
      ],
    });
    expect(selection?.carrierId).toBe("c-cny");
    expect(selection?.reason).toContain("ignored 1 quote(s) in other currencies");
  });

  it("falls back to the caller carrier when there is no quote", () => {
    const selection = selectCarrier({
      policy: policy({}),
      requestedCarrierId: "c-1",
      candidates: [candidate({ carrierId: "c-1", origin: "CALLER" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-1", strategy: "LOWEST_PRICE" });
    expect(selection?.reason).toContain("no rate quote");
  });
});

describe("FASTEST", () => {
  it("picks the shortest transit time", () => {
    const selection = selectCarrier({
      policy: policy({ strategy: "FASTEST" }),
      requestedCarrierId: null,
      candidates: [
        candidate({ carrierId: "c-1", transitDays: 3, amountMinor: 1000, currency: "CNY" }),
        candidate({ carrierId: "c-2", transitDays: 1, amountMinor: 4000, currency: "CNY" }),
      ],
    });
    expect(selection).toMatchObject({ carrierId: "c-2", strategy: "FASTEST", transitDays: 1 });
    expect(selection?.reason).toContain("1 day");
  });

  it("breaks transit ties with the cheaper quote", () => {
    const selection = selectCarrier({
      policy: policy({ strategy: "FASTEST" }),
      requestedCarrierId: null,
      candidates: [
        candidate({ carrierId: "c-1", transitDays: 2, amountMinor: 5000, currency: "CNY" }),
        candidate({ carrierId: "c-2", transitDays: 2, amountMinor: 3000, currency: "CNY" }),
      ],
    });
    expect(selection?.carrierId).toBe("c-2");
  });

  it("falls back when no transit time is known", () => {
    const selection = selectCarrier({
      policy: policy({ strategy: "FASTEST" }),
      requestedCarrierId: null,
      candidates: [candidate({ carrierId: "c-9", origin: "DEFAULT" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-9", strategy: "FASTEST" });
    expect(selection?.reason).toContain("no transit time");
  });
});

describe("SPECIFIED", () => {
  const specified = policy({
    strategy: "SPECIFIED",
    preferredCarrierId: "c-7",
    preferredCarrierName: "Seven Logistics",
  });

  it("prefers the carrier requested by the caller", () => {
    const selection = selectCarrier({
      policy: specified,
      requestedCarrierId: "c-1",
      candidates: [
        candidate({ carrierId: "c-1", origin: "CALLER" }),
        candidate({ carrierId: "c-7", origin: "POLICY" }),
      ],
    });
    expect(selection).toMatchObject({ carrierId: "c-1", strategy: "SPECIFIED" });
    expect(selection?.reason).toContain("requested by the caller");
  });

  it("uses the configured carrier when the caller passes none", () => {
    const selection = selectCarrier({
      policy: specified,
      requestedCarrierId: null,
      candidates: [candidate({ carrierId: "c-7", origin: "POLICY" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-7", strategy: "SPECIFIED" });
    expect(selection?.reason).toContain("carrier policy");
  });

  it("falls back when the configured carrier is unavailable", () => {
    const selection = selectCarrier({
      policy: specified,
      requestedCarrierId: null,
      candidates: [candidate({ carrierId: "c-9", origin: "DEFAULT" })],
    });
    expect(selection).toMatchObject({ carrierId: "c-9", strategy: "SPECIFIED" });
    expect(selection?.reason).toContain("c-7");
    expect(selection?.reason).toContain("not available");
  });
});

describe("CarrierPolicyInputSchema", () => {
  it("requires an id and a name for SPECIFIED", () => {
    const result = CarrierPolicyInputSchema.safeParse({ strategy: "SPECIFIED" });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "preferredCarrierId",
      "preferredCarrierName",
    ]);
  });

  it("accepts SPECIFIED with an id and a name", () => {
    const result = CarrierPolicyInputSchema.safeParse({
      strategy: "SPECIFIED",
      preferredCarrierId: "6f0b4a3e-1b1f-4c39-9f8b-6c9f4f1e2a10",
      preferredCarrierName: "Seven Logistics",
    });
    expect(result.success).toBe(true);
  });

  it("rejects unknown strategies", () => {
    expect(CarrierPolicyInputSchema.safeParse({ strategy: "CHEAPEST" }).success).toBe(false);
  });
});
