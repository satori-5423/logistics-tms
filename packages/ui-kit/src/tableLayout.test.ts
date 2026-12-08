import { describe, expect, it, vi } from "vitest";
import {
  TABLE_LAYOUT_VERSION,
  applyTableLayoutPatch,
  createDefaultTableLayout,
  loadTableLayout,
  mergeTableLayout,
  normalizeTableLayout,
  parseTableLayout,
  saveTableLayout,
  serializeTableLayout,
  type TableLayout,
} from "./tableLayout.ts";
import type { StorageLike } from "./storage.ts";

const fields = ["reference", "customerName", "status"];

function layout(overrides: Partial<TableLayout> = {}): TableLayout {
  return {
    version: TABLE_LAYOUT_VERSION,
    columnVisibilityModel: { status: false },
    orderedFields: ["status", "reference", "customerName"],
    density: "compact",
    ...overrides,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    removeItem: vi.fn((key: string) => void data.delete(key)),
    data,
  } satisfies StorageLike & { data: Map<string, string> };
}

describe("table layout parsing", () => {
  it("round-trips a valid layout", () => {
    expect(parseTableLayout(serializeTableLayout(layout()), fields)).toEqual(layout());
  });

  it("ignores corrupt JSON", () => {
    expect(parseTableLayout("{not json", fields)).toBeNull();
  });

  it("ignores old versions", () => {
    expect(parseTableLayout(JSON.stringify({ ...layout(), version: 0 }), fields)).toBeNull();
  });

  it("drops unknown columns and appends new ones", () => {
    const result = normalizeTableLayout(
      {
        version: 1,
        columnVisibilityModel: { missing: false, status: false },
        orderedFields: ["missing", "status", "status"],
        density: "comfortable",
      },
      fields,
    );
    expect(result).toEqual({
      version: 1,
      columnVisibilityModel: { status: false },
      orderedFields: ["status", "reference", "customerName"],
      density: "comfortable",
    });
  });

  it("falls back to standard density and keeps default visibility", () => {
    const result = normalizeTableLayout({ version: 1, density: "invalid" }, fields);
    expect(result).toEqual({
      version: 1,
      columnVisibilityModel: {},
      orderedFields: fields,
      density: "standard",
    });
  });
});

describe("table layout storage", () => {
  it("does not read or write with an empty storage key", () => {
    const storage = memoryStorage();
    expect(loadTableLayout("", fields, storage)).toBeNull();
    saveTableLayout("", layout(), storage);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("loads and saves through storage", () => {
    const storage = memoryStorage({ "table.orders": serializeTableLayout(layout()) });
    expect(loadTableLayout("table.orders", fields, storage)).toEqual(layout());
    saveTableLayout("table.orders", layout({ density: "comfortable" }), storage);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(loadTableLayout("table.orders", fields, storage)?.density).toBe("comfortable");
  });
});

describe("mergeTableLayout", () => {
  it("keeps null until the user has a layout", () => {
    expect(mergeTableLayout(null, fields)).toBeNull();
    expect(createDefaultTableLayout(fields).orderedFields).toEqual(fields);
  });
});

describe("applyTableLayoutPatch", () => {
  it("creates the first layout from a column order change", () => {
    expect(
      applyTableLayoutPatch(null, { orderedFields: ["status", "reference", "customerName"] }, fields),
    ).toEqual({
      version: TABLE_LAYOUT_VERSION,
      columnVisibilityModel: {},
      orderedFields: ["status", "reference", "customerName"],
      density: "standard",
    });
  });

  it("keeps existing visibility and density when the order changes", () => {
    const result = applyTableLayoutPatch(
      layout({ density: "comfortable", columnVisibilityModel: { customerName: false } }),
      { orderedFields: ["reference", "status", "customerName"] },
      fields,
    );
    expect(result.density).toBe("comfortable");
    expect(result.columnVisibilityModel).toEqual({ customerName: false });
    expect(result.orderedFields).toEqual(["reference", "status", "customerName"]);
  });
});
