import { useState } from "react";
import { Alert, Tab, Tabs } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import ReportingKpiPanel from "../features/reporting/ReportingKpiPanel.tsx";
import ReportingOperationsPanel from "../features/reporting/ReportingOperationsPanel.tsx";
import ReportingPanel from "../features/reporting/ReportingPanel.tsx";

export default function ReportingPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();
  const [view, setView] = useState<"summary" | "operations" | "kpi">("summary");

  if (!hasPermission(principal, "reporting:read")) {
    return (
      <Page title={t("reporting.title")}>
        <Alert severity="warning">{t("reporting.noPermission")}</Alert>
      </Page>
    );
  }

  return (
    <Page title={t("reporting.title")} subtitle={t("reporting.subtitle")}>
      <Tabs
        value={view}
        onChange={(_event, value: "summary" | "operations" | "kpi") => setView(value)}
        variant="scrollable"
        allowScrollButtonsMobile
      >
        <Tab value="summary" label={t("reporting.tabs.summary")} />
        <Tab value="operations" label={t("reporting.tabs.operations")} />
        <Tab value="kpi" label={t("reporting.tabs.kpi")} />
      </Tabs>
      {view === "summary" ? (
        <ReportingPanel />
      ) : view === "operations" ? (
        <ReportingOperationsPanel />
      ) : (
        <ReportingKpiPanel />
      )}
    </Page>
  );
}
