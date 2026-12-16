import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { I18nextProvider } from "react-i18next";
import { createPortalI18n, createPortalQueryClient, registerPortalServiceWorker } from "@logistics/ui-kit";
import { AuthProvider } from "./auth.tsx";
import BrandingProvider from "./features/branding/BrandingProvider.tsx";
import { router } from "./router.tsx";
import ToastHost from "./ToastHost.tsx";

const featureCatalogs = import.meta.glob("./features/*/i18n/*.json", { eager: true });
const i18n = createPortalI18n(featureCatalogs);
const queryClient = createPortalQueryClient();
registerPortalServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrandingProvider>
            <ToastHost>
              <RouterProvider router={router} />
            </ToastHost>
          </BrandingProvider>
        </AuthProvider>
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>,
);
