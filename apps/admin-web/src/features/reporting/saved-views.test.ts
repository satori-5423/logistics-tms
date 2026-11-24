import { describe, expect, it } from "vitest";
import {
  createSavedView,
  loadSavedViews,
  MAX_SAVED_VIEWS,
  persistSavedViews,
  removeSavedView,
  REPORTING_SAVED_VIEWS_KEY,
  type SavedView,
} from "./saved-views.ts";

function view(id: string, name = `View ${id}`): SavedView {
  return { id, name, tab: "summary", from: "2026-12-01", to: "2026-12-11", groupBy: "customer" };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("createSavedView", () => {
  it("creates a trimmed saved view", () => {
    const result = createSavedView([], {
      id: "v1",
      name: "  Monthly  ",
      tab: "summary",
      from: "2026-12-01",
      to: "2026-12-11",
      groupBy: "customer",
    });
    expect(result).toEqual({
      ok: true,
      view: {
        id: "v1",
        name: "Monthly",
        tab: "summary",
        from: "2026-12-01",
        to: "2026-12-11",
        groupBy: "customer",
      },
      views: [expect.objectContaining({ id: "v1", name: "Monthly" })],
    });
  });

  it("rejects empty and duplicate names", () => {
    expect(
      createSavedView([], {
        name: " ",
        tab: "summary",
        from: "a",
        to: "b",
        groupBy: "customer",
      }),
    ).toEqual({ ok: false, error: "nameRequired" });
    expect(
      createSavedView([view("v1", "Monthly")], {
        name: " monthly ",
        tab: "summary",
        from: "a",
        to: "b",
        groupBy: "customer",
      }),
    ).toEqual({ ok: false, error: "duplicate" });
  });

  it("enforces the saved view limit", () => {
    const views = Array.from({ length: MAX_SAVED_VIEWS }, (_, index) => view(String(index)));
    expect(
      createSavedView(views, {
        name: "Another",
        tab: "summary",
        from: "a",
        to: "b",
        groupBy: "customer",
      }),
    ).toEqual({ ok: false, error: "limit" });
  });
});

describe("removeSavedView", () => {
  it("removes by id", () => {
    expect(removeSavedView([view("a"), view("b")], "a")).toEqual([view("b")]);
  });
});

describe("saved view storage", () => {
  it("round-trips valid views and ignores invalid entries", () => {
    const storage = memoryStorage();
    persistSavedViews(storage, [view("a"), view("b")]);
    expect(loadSavedViews(storage)).toHaveLength(2);
    storage.data[REPORTING_SAVED_VIEWS_KEY] = JSON.stringify([view("a"), { nope: true }]);
    expect(loadSavedViews(storage)).toEqual([view("a")]);
  });

  it("returns an empty list for invalid JSON", () => {
    const storage = memoryStorage({ [REPORTING_SAVED_VIEWS_KEY]: "not json" });
    expect(loadSavedViews(storage)).toEqual([]);
  });
});
