import en from "../i18n/en.json";
import zhCN from "../i18n/zh-CN.json";
import ja from "../i18n/ja.json";

/**
 * Shell and dashboard strings owned by the UI kit. The admin entry point merges
 * them with the feature catalogs before creating the i18next instance.
 */
export const uiKitResources: Record<string, Record<string, unknown>> = {
  en: en as Record<string, unknown>,
  "zh-CN": zhCN as Record<string, unknown>,
  ja: ja as Record<string, unknown>,
};

/** Reads a dotted string key from the ui-kit bundle without mutating i18next. */
export function uiKitText(locale: string, key: string): string | undefined {
  const bundle = uiKitResources[locale] ?? uiKitResources.en;
  let value: unknown = bundle;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return typeof value === "string" ? value : undefined;
}
