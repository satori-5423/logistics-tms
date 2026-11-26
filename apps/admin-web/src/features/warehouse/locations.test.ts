import { describe, expect, it, vi } from "vitest";
import type { StockLocation } from "@logistics/api-client";
import {
  activeLocations,
  canArchiveLocation,
  canAssignLocation,
  locationCode,
  isLocationDraftValid,
  LOCATIONS_SECTION_ID,
  locationsCardSx,
  locationDraftErrors,
  locationsForWarehouse,
  parseCapacityInput,
  scrollToLocations,
  stockUnitsByLocation,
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

describe("parseCapacityInput", () => {
  it("treats a blank value as unlimited capacity", () => {
    expect(parseCapacityInput("")).toEqual({ valid: true, capacity: null });
    expect(parseCapacityInput("   ")).toEqual({ valid: true, capacity: null });
  });

  it("accepts non-negative whole numbers", () => {
    expect(parseCapacityInput("0")).toEqual({ valid: true, capacity: 0 });
    expect(parseCapacityInput(" 120 ")).toEqual({ valid: true, capacity: 120 });
  });

  it("rejects fractions, negatives and text", () => {
    for (const value of ["-1", "1.5", "abc", "1e3"]) {
      expect(parseCapacityInput(value)).toEqual({ valid: false });
    }
  });
});

describe("stockUnitsByLocation", () => {
  it("sums on-hand units per location and ignores unassigned stock", () => {
    const row = (locationId: string | null, qtyOnHand: number) => ({
      id: `s-${locationId ?? "none"}-${qtyOnHand}`,
      warehouseId: "w1",
      itemId: "i1",
      itemName: "Item",
      batch: null,
      expiryDate: null,
      qtyOnHand,
      qtyAllocated: 0,
      qtyAvailable: qtyOnHand,
      locationId,
    });
    const stock = [row("l1", 3), row("l1", 4), row("l2", 1), row(null, 99)];
    expect([...stockUnitsByLocation(stock).entries()].sort()).toEqual([
      ["l1", 7],
      ["l2", 1],
    ]);
  });
});

describe("location draft validation", () => {
  it("flags empty or whitespace-only required fields", () => {
    expect(locationDraftErrors({ warehouseId: "", code: " ", name: "" })).toEqual({
      warehouseId: true,
      code: true,
      name: true,
    });
    expect(locationDraftErrors({ warehouseId: "w1", code: "A-01", name: "Aisle A" })).toEqual({
      warehouseId: false,
      code: false,
      name: false,
    });
  });

  it("accepts a complete draft", () => {
    expect(isLocationDraftValid({ warehouseId: "w1", code: "A-01", name: "Aisle A" })).toBe(true);
    expect(isLocationDraftValid({ warehouseId: "w1", code: "", name: "Aisle A" })).toBe(false);
  });
});

describe("scrollToLocations", () => {
  it("scrolls and focuses the locations section", () => {
    const scrollIntoView = vi.fn();
    const focus = vi.fn();
    const getElementById = vi.fn(() => ({ scrollIntoView, focus }));
    vi.stubGlobal("document", { getElementById });
    expect(scrollToLocations()).toBe(true);
    expect(getElementById).toHaveBeenCalledWith(LOCATIONS_SECTION_ID);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    vi.unstubAllGlobals();
  });

  it("falls back to instant scrolling when smooth scrolling throws", () => {
    const scrollIntoView = vi.fn((argument: unknown) => {
      if (typeof argument === "object") throw new Error("unsupported");
    });
    vi.stubGlobal("document", { getElementById: () => ({ scrollIntoView, focus: vi.fn() }) });
    expect(scrollToLocations()).toBe(true);
    expect(scrollIntoView).toHaveBeenLastCalledWith(true);
    vi.unstubAllGlobals();
  });

  it("reports missing targets and documents", () => {
    vi.stubGlobal("document", { getElementById: () => null });
    expect(scrollToLocations()).toBe(false);
    vi.stubGlobal("document", undefined);
    expect(scrollToLocations()).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("locationsCardSx", () => {
  it("keeps a scroll offset without an outline by default", () => {
    expect(locationsCardSx(false)).toEqual({ scrollMarginTop: 16 });
  });

  it("outlines the card while highlighted", () => {
    const sx = locationsCardSx(true) as Record<string, unknown>;
    expect(sx.scrollMarginTop).toBe(16);
    expect(sx.outline).toBe("2px solid");
    expect(sx.outlineColor).toBe("primary.main");
    expect(sx.boxShadow).toBe(6);
  });
});
