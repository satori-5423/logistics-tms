import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { I18nextProvider } from "react-i18next";
import { createPortalI18n, createPortalQueryClient, registerPortalServiceWorker, theme } from "@logistics/ui-kit";
import { AuthProvider } from "./auth.tsx";
import { router } from "./router.tsx";
import { OfflineQueueProvider } from "./features/offline/OfflineQueueContext.tsx";

const featureCatalogs = import.meta.glob("./features/*/i18n/*.json", { eager: true });
const i18n = createPortalI18n(featureCatalogs);
const queryClient = createPortalQueryClient();
registerPortalServiceWorker();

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
