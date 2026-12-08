import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultStorage } from "./storage.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("defaultStorage", () => {
  it("returns null when localStorage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(defaultStorage()).toBeNull();
  });

  it("returns localStorage when it is available", () => {
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("localStorage", storage);
    expect(defaultStorage()).toBe(storage);
  });

  it("returns null when reading localStorage throws", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      expect(defaultStorage()).toBeNull();
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});
