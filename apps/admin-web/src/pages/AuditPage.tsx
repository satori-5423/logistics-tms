import { Alert, Stack } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../auth.tsx";
import AuditLogsPanel from "../features/audit/AuditLogsPanel.tsx";
import SystemHealthCard from "../features/audit/SystemHealthCard.tsx";

export default function AuditPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();

  if (!hasPermission(principal, "platform:admin")) {
    return (
      <Page title={t("audit.title")}>
        <Alert severity="warning">{t("audit.noPermission")}</Alert>
      </Page>
    );
  }

  return (
    <Page title={t("audit.title")} subtitle={t("audit.subtitle")}>
      <Stack spacing={2}>
        <SystemHealthCard />
        <AuditLogsPanel />
      </Stack>
    </Page>
  );
}
