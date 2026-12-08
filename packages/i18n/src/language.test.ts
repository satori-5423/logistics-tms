import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDocumentLanguage, createI18n, setLanguage, toLanguageCode } from "./index.ts";

const resources = {
  en: { greeting: "Hello" },
  "zh-CN": { greeting: "你好" },
  ja: { greeting: "こんにちは" },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("setLanguage", () => {
  it("switches the provided app instance", () => {
    const changeLanguage = vi.fn().mockResolvedValue(undefined);
    setLanguage({ changeLanguage }, "ja");
    expect(changeLanguage).toHaveBeenCalledWith("ja");
  });

  it("updates the document language", () => {
    const documentElement = { lang: "" };
    vi.stubGlobal("document", { documentElement });
    const changeLanguage = vi.fn().mockResolvedValue(undefined);

    setLanguage({ changeLanguage }, "ja");

    expect(documentElement.lang).toBe("ja");
  });
});

describe("document language", () => {
  it("maps i18next language tags to supported document languages", () => {
    expect(toLanguageCode("en-US")).toBe("en");
    expect(toLanguageCode("zh-TW")).toBe("zh-CN");
    expect(toLanguageCode("ja-JP")).toBe("ja");
    expect(toLanguageCode("fr")).toBe("en");
  });

  it("follows the language of an i18n instance", async () => {
    const documentElement = { lang: "" };
    vi.stubGlobal("document", { documentElement });
    vi.stubGlobal("navigator", { language: "en-US" });

    const instance = createI18n(resources);
    expect(documentElement.lang).toBe("en");

    await instance.changeLanguage("ja");
    expect(documentElement.lang).toBe("ja");

    await instance.changeLanguage("zh-CN");
    expect(documentElement.lang).toBe("zh-CN");
  });

  it("does nothing when there is no document", () => {
    expect(() => applyDocumentLanguage("ja")).not.toThrow();
  });
});
