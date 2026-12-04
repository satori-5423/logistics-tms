import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { I18nextProvider } from "react-i18next";
import { theme, uiKitResources } from "@logistics/ui-kit";
import { createI18n, mergeLocaleBundles } from "@logistics/i18n";
import { AuthProvider } from "./auth.tsx";
import { router } from "./router.tsx";
import { OfflineQueueProvider } from "./features/offline/OfflineQueueContext.tsx";

const featureCatalogs = import.meta.glob("./features/*/i18n/*.json", { eager: true });
const uiKitCatalogs = Object.fromEntries(
  Object.entries(uiKitResources).map(([locale, bundle]) => [`./ui-kit/i18n/${locale}.json`, bundle]),
);
const i18n = createI18n(mergeLocaleBundles({ ...featureCatalogs, ...uiKitCatalogs }));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <OfflineQueueProvider>
              <RouterProvider router={router} />
            </OfflineQueueProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nextProvider>
  </StrictMode>,
);
