import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ToastProvider } from "@logistics/ui-kit";

export default function ToastHost({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return <ToastProvider closeLabel={t("actions.close")}>{children}</ToastProvider>;
}
