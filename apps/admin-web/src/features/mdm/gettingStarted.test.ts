import { describe, expect, it } from "vitest";
import {
  dismissGettingStarted,
  GETTING_STARTED_DISMISS_KEY,
  gettingStartedProgress,
  gettingStartedState,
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

describe("gettingStartedState", () => {
  it("points at the first incomplete step and computes completion", () => {
    const state = gettingStartedState({ settings: false, masterData: false, firstOrder: false, allDone: false });
    expect(state).toEqual({
      currentStep: "settings",
      currentIndex: 1,
      doneCount: 0,
      total: 3,
      percent: 0,
    });
  });

  it("advances to master data after settings", () => {
    const state = gettingStartedState({ settings: true, masterData: false, firstOrder: false, allDone: false });
    expect(state.currentStep).toBe("masterData");
    expect(state.currentIndex).toBe(2);
    expect(state.percent).toBe(33);
  });

  it("advances to the first order after master data", () => {
    const state = gettingStartedState({ settings: true, masterData: true, firstOrder: false, allDone: false });
    expect(state).toEqual({
      currentStep: "firstOrder",
      currentIndex: 3,
      doneCount: 2,
      total: 3,
      percent: 67,
    });
  });

  it("has no current step when everything is done", () => {
    expect(
      gettingStartedState({ settings: true, masterData: true, firstOrder: true, allDone: true }),
    ).toEqual({ currentStep: null, currentIndex: 3, doneCount: 3, total: 3, percent: 100 });
  });

  it("keeps guiding from the first incomplete step even if later steps are done", () => {
    const state = gettingStartedState({ settings: true, masterData: false, firstOrder: true, allDone: false });
    expect(state.currentStep).toBe("masterData");
    expect(state.doneCount).toBe(2);
    expect(state.percent).toBe(67);
  });
});
