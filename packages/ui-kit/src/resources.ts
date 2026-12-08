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
