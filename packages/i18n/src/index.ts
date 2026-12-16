import i18n, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";
import ja from "./locales/ja.json";

export const SUPPORTED_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "zh-CN", label: "简体中文" },
  { code: "ja", label: "日本語" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

const STORAGE_KEY = "logistics.language";

/** Maps an i18next language tag to one of the supported document languages. */
export function toLanguageCode(language: string): LanguageCode {
  const normalized = language.toLowerCase();
  if (normalized.startsWith("zh")) return "zh-CN";
  if (normalized.startsWith("ja")) return "ja";
  return "en";
}

/**
 * Keeps the document language in sync with the UI language so screen readers,
 * browser translation and spell checkers use the right rules.
 */
export function applyDocumentLanguage(language: string): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  document.documentElement.lang = toLanguageCode(language);
}

export const commonResources: Record<string, Record<string, unknown>> = {
  en: en as Record<string, unknown>,
  "zh-CN": zhCN as Record<string, unknown>,
  ja: ja as Record<string, unknown>,
};

export function detectLanguage(): LanguageCode {
  const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
  if (stored && SUPPORTED_LANGUAGES.some((item) => item.code === stored)) return stored as LanguageCode;
  const browser = typeof navigator === "undefined" ? "en" : navigator.language;
  if (browser.startsWith("zh")) return "zh-CN";
  if (browser.startsWith("ja")) return "ja";
  return "en";
}

/** Recursively merges feature catalogs into the common bundle. */
export function mergeLocaleBundles(
  featureModules: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {
    en: { ...(commonResources["en"] ?? {}) },
    "zh-CN": { ...(commonResources["zh-CN"] ?? {}) },
    ja: { ...(commonResources["ja"] ?? {}) },
  };
  for (const [path, module] of Object.entries(featureModules)) {
    const match = path.match(/i18n\/([^/]+)\.json$/);
    if (!match) continue;
    const locale = match[1]!;
    const data = ((module as { default?: unknown }).default ?? module) as Record<string, unknown>;
    out[locale] = deepMerge(out[locale] ?? {}, data);
  }
  return out;
}

export function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const current = result[key];
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      current !== null &&
      typeof current === "object" &&
      !Array.isArray(current)
    ) {
      result[key] = deepMerge(current as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function createI18n(resources: Record<string, Record<string, unknown>>) {
  const instance = i18n.createInstance();
  const initialLanguage = detectLanguage();
  const namespaced = Object.fromEntries(
    Object.entries(resources).map(([language, bundle]) => [language, { translation: bundle }]),
  );
  applyDocumentLanguage(initialLanguage);
  instance.on("languageChanged", (language) => applyDocumentLanguage(language));
  void instance.use(initReactI18next).init({
    resources: namespaced as unknown as Resource,
    lng: initialLanguage,
    initAsync: false,
    fallbackLng: "en",
    supportedLngs: SUPPORTED_LANGUAGES.map((item) => item.code),
    interpolation: { escapeValue: false },
  });
  return instance;
}

/**
 * Switch an app's i18n instance and remember the choice. The instance must be
 * the one created by createI18n for that app; the package-level default
 * instance is never initialised.
 */
export function setLanguage(
  instance: { changeLanguage(language: string): Promise<unknown> },
  language: LanguageCode,
): void {
  applyDocumentLanguage(language);
  if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, language);
  void instance.changeLanguage(language);
}

export {
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  DEFAULT_TIME_ZONE,
  currencyFractionDigits,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  type DateInput,
  type FormatDateOptions,
  type FormatDateTimeOptions,
  type FormatMoneyOptions,
  type FormatNumberOptions,
  type LocaleInput,
  type MoneyInput,
} from "./format.ts";

export { en, zhCN, ja };
