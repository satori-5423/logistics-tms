import { describe, expect, it } from "vitest";
import { CarrierContractSchema } from "./dto.ts";

const CONTRACT = {
  id: "11111111-1111-4111-8111-111111111111",
  carrierId: "22222222-2222-4222-8222-222222222222",
  carrierName: "Demo carrier",
  contractNo: "CT-2026-001",
  validFrom: "2026-01-01",
  validTo: "2026-12-31",
  notes: null,
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("CarrierContractSchema", () => {
  it("parses a contract with optional fields", () => {
    expect(CarrierContractSchema.parse(CONTRACT)).toEqual(CONTRACT);
  });

  it("accepts an archive timestamp and rejects a malformed date", () => {
    expect(
      CarrierContractSchema.parse({ ...CONTRACT, archivedAt: "2026-02-01T00:00:00.000Z" }).archivedAt,
    ).toBe("2026-02-01T00:00:00.000Z");
    expect(CarrierContractSchema.safeParse({ ...CONTRACT, validTo: "31/12/2026" }).success).toBe(false);
  });
});
