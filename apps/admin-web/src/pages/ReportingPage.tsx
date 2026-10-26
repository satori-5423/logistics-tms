import { Alert } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import ReportingPanel from "../features/reporting/ReportingPanel.tsx";

export default function ReportingPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();

  if (!hasPermission(principal, "reporting:read")) {
    return (
      <Page title={t("reporting.title")}>
        <Alert severity="warning">{t("reporting.noPermission")}</Alert>
      </Page>
    );
  }

  return (
    <Page title={t("reporting.title")} subtitle={t("reporting.subtitle")}>
      <ReportingPanel />
    </Page>
  );
}
