import { QueryClient } from "@tanstack/react-query";
import { createI18n, mergeLocaleBundles } from "@logistics/i18n";
import { uiKitResources } from "./resources.ts";

/** Builds an i18n instance from feature catalogs plus the shared UI-kit bundle. */
export function createPortalI18n(featureCatalogs: Record<string, unknown>) {
  const uiKitCatalogs = Object.fromEntries(
    Object.entries(uiKitResources).map(([locale, bundle]) => [
      `./ui-kit/i18n/${locale}.json`,
      bundle,
    ]),
  );
  return createI18n(mergeLocaleBundles({ ...featureCatalogs, ...uiKitCatalogs }));
}

/** Query client defaults shared by the admin, customer and driver portals. */
export function createPortalQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  });
}

/** Registers the production service worker for PWA portals. */
export function registerPortalServiceWorker(): void {
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    });
  }
}
