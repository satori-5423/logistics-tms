import { describe, expect, it } from "vitest";
import type { Carrier } from "@logistics/contracts";
import type { CarrierPolicy } from "./carrier-selection.ts";
import { buildCandidates } from "./waybill-service.ts";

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
});
