import i18next from "i18next";
import { beforeAll, describe, expect, it } from "vitest";
import en from "./i18n/en.json";
import ja from "./i18n/ja.json";
import zhCN from "./i18n/zh-CN.json";

const instance = i18next.createInstance();

beforeAll(async () => {
  await instance.init({
    resources: {
      en: { translation: en },
      "zh-CN": { translation: zhCN },
      ja: { translation: ja },
    },
    lng: "en",
    fallbackLng: "en",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
});

describe("import failure toast copy", () => {
  it("uses the singular form for one failed row in English", () => {
    expect(instance.t("mdm.import.donePartial", { count: 1 })).toBe("1 row failed to import");
  });

  it("uses the plural form for several failed rows in English", () => {
    expect(instance.t("mdm.import.donePartial", { count: 2 })).toBe("2 rows failed to import");
  });

  it("keeps non-plural notices unchanged when a count is passed", () => {
    expect(instance.t("mdm.import.done", { count: 0 })).toBe("Import finished");
    expect(instance.t("mdm.import.doneFailed", { count: 2 })).toBe("Import failed");
  });

  it("resolves the plural keys in zh-CN and ja with interpolation", async () => {
    await instance.changeLanguage("zh-CN");
    const zhExpected = zhCN.mdm.import.donePartial_other.replace("{{count}}", "2");
    expect(instance.t("mdm.import.donePartial", { count: 2 })).toBe(zhExpected);

    await instance.changeLanguage("ja");
    const jaExpected = ja.mdm.import.donePartial_other.replace("{{count}}", "1");
    expect(instance.t("mdm.import.donePartial", { count: 1 })).toBe(jaExpected);

    await instance.changeLanguage("en");
  });
});
