import { describe, expect, it } from "vitest";
import en from "./i18n/en.json";
import ja from "./i18n/ja.json";
import zhCN from "./i18n/zh-CN.json";

const catalogs = { en, "zh-CN": zhCN, ja };

describe("task pod kind labels", () => {
  it("keeps podKind as a translation map and uses a separate select label", () => {
    for (const catalog of Object.values(catalogs)) {
      expect(typeof catalog.tasks.podKind).toBe("object");
      expect(catalog.tasks.podKind.PHOTO).toEqual(expect.any(String));
      expect(catalog.tasks.podKind.SIGNATURE).toEqual(expect.any(String));
      expect(catalog.tasks.podKind.DOCUMENT).toEqual(expect.any(String));
      expect(typeof catalog.tasks.podKindLabel).toBe("string");
    }
  });
});
