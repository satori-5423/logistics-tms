import { describe, expect, it } from "vitest";
import en from "../../../apps/admin-web/src/features/billing/i18n/en.json";
import ja from "../../../apps/admin-web/src/features/billing/i18n/ja.json";
import zhCN from "../../../apps/admin-web/src/features/billing/i18n/zh-CN.json";

const LOCALES = {
  en,
  "zh-CN": zhCN,
  ja,
} as const;

const BILLING_LABEL_KEYS = ["billing.carrier", "billing.origin", "billing.destination"] as const;

function valueAt(catalog: Record<string, unknown>, key: string): unknown {
  let current: unknown = catalog;
  for (const part of key.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

describe("billing locale labels", () => {
  for (const [locale, catalog] of Object.entries(LOCALES)) {
    it(`defines carrier and route labels in ${locale}`, () => {
      for (const key of BILLING_LABEL_KEYS) {
        const value = valueAt(catalog as Record<string, unknown>, key);
        expect(value, `${locale}:${key}`).toBeTypeOf("string");
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(value, `${locale}:${key}`).not.toBe(key);
      }
    });
  }
});
