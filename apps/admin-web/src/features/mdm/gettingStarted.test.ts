import { describe, expect, it } from "vitest";
import {
  dismissGettingStarted,
  GETTING_STARTED_DISMISS_KEY,
  gettingStartedProgress,
  isGettingStartedDismissed,
} from "./gettingStarted.ts";

describe("gettingStartedProgress", () => {
  it("completes steps when their data exists", () => {
    expect(
      gettingStartedProgress({ settings: true, warehouses: 1, customers: 1, items: 1, orders: 1 }),
    ).toEqual({ settings: true, masterData: true, firstOrder: true, allDone: true });
  });

  it("keeps master data pending until all three lists have data", () => {
    expect(
      gettingStartedProgress({ settings: true, warehouses: 1, customers: 0, items: 3, orders: 2 }),
    ).toEqual({ settings: true, masterData: false, firstOrder: true, allDone: false });
    expect(
      gettingStartedProgress({ settings: true, warehouses: 0, customers: 0, items: 0, orders: 0 }),
    ).toEqual({ settings: true, masterData: false, firstOrder: false, allDone: false });
  });
});

describe("getting started dismissal", () => {
  it("round-trips the localStorage flag", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    } as unknown as Storage;
    expect(isGettingStartedDismissed(storage)).toBe(false);
    dismissGettingStarted(storage);
    expect(storage.getItem(GETTING_STARTED_DISMISS_KEY)).toBe("1");
    expect(isGettingStartedDismissed(storage)).toBe(true);
  });

  it("never throws when storage is unavailable", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(isGettingStartedDismissed(storage)).toBe(false);
    expect(() => dismissGettingStarted(storage)).not.toThrow();
    expect(isGettingStartedDismissed(null)).toBe(false);
    expect(() => dismissGettingStarted(null)).not.toThrow();
  });
});
