import { afterEach, describe, expect, it, vi } from "vitest";
import { createI18n } from "@logistics/i18n";

const STORAGE_KEY = "logistics.language";

const resources = {
  en: { greeting: "Hello" },
  "zh-CN": { greeting: "Hello zh-CN" },
  ja: { greeting: "Hello ja" },
};

function memoryStorage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
    removeItem: vi.fn((key: string) => void values.delete(key)),
    clear: vi.fn(() => values.clear()),
    key: vi.fn((index: number) => [...values.keys()][index] ?? null),
    get length() {
      return values.size;
    },
    values,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("stored language survives full-page initialization", () => {
  it("uses the stored zh-CN language instead of the English browser language", () => {
    const storage = memoryStorage({ [STORAGE_KEY]: "zh-CN" });
    const documentElement = { lang: "" };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { language: "en-US" });
    vi.stubGlobal("document", { documentElement });

    const instance = createI18n(resources);

    expect(instance.language).toBe("zh-CN");
    expect(documentElement.lang).toBe("zh-CN");
    expect(storage.values.get(STORAGE_KEY)).toBe("zh-CN");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("keeps the stored language when a second app instance simulates a refresh", () => {
    const storage = memoryStorage({ [STORAGE_KEY]: "zh-CN" });
    const documentElement = { lang: "" };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { language: "en-US" });
    vi.stubGlobal("document", { documentElement });

    createI18n(resources);
    const refreshed = createI18n(resources);

    expect(refreshed.language).toBe("zh-CN");
    expect(documentElement.lang).toBe("zh-CN");
    expect(storage.values.get(STORAGE_KEY)).toBe("zh-CN");
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
