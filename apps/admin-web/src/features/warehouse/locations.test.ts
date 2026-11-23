import { describe, expect, it } from "vitest";
import type { StockLocation } from "@logistics/api-client";
import {
  activeLocations,
  canArchiveLocation,
  canAssignLocation,
  locationCode,
  locationsForWarehouse,
} from "./locations.ts";

function location(overrides: Partial<StockLocation>): StockLocation {
  return {
    id: "l1",
    warehouseId: "w1",
    code: "A-01",
    name: "Aisle A",
    zone: "",
    capacity: null,
    active: true,
    createdAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("location helpers", () => {
  const list = [
    location({ id: "l1", code: "A-01" }),
    location({ id: "l2", warehouseId: "w2", code: "B-01", active: false }),
    location({ id: "l3", code: "A-02", active: false }),
  ];

  it("filters by warehouse", () => {
    expect(locationsForWarehouse(list, "w1").map((item) => item.id)).toEqual(["l1", "l3"]);
    expect(locationsForWarehouse(list, "w2").map((item) => item.id)).toEqual(["l2"]);
  });

  it("keeps only active locations", () => {
    expect(activeLocations(list).map((item) => item.id)).toEqual(["l1"]);
  });

  it("resolves the code of a stock location", () => {
    expect(locationCode("l1", list)).toBe("A-01");
    expect(locationCode("missing", list)).toBe("missing");
    expect(locationCode(null, list)).toBeNull();
    expect(locationCode(undefined, list)).toBeNull();
  });

  it("archives only active locations", () => {
    expect(canArchiveLocation({ active: true })).toBe(true);
    expect(canArchiveLocation({ active: false })).toBe(false);
  });

  it("assigns only an active location", () => {
    expect(canAssignLocation(undefined)).toBe(false);
    expect(canAssignLocation(list[0]!)).toBe(true);
    expect(canAssignLocation(list[1]!)).toBe(false);
  });
});
