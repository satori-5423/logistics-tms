import { Alert, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { accountSummary } from "../features/account/summary.ts";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body1">{value}</Typography>
    </Stack>
  );
}

export default function AccountPage() {
  const { t } = useTranslation();
  const { principal } = useAuth();
  if (!principal) return null;

  const summary = accountSummary(principal);
  const bound = summary.binding === "bound";

  return (
    <Page title={t("account.title")} subtitle={t("account.subtitle")}>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Field label={t("account.username")} value={summary.username} />
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">
                {t("account.binding")}
              </Typography>
              <Chip
                size="small"
                color={bound ? "success" : "warning"}
                label={bound ? t("account.bound") : t("account.pending")}
                sx={{ alignSelf: "flex-start" }}
              />
            </Stack>
            <Field
              label={t("account.customerReference")}
              value={summary.customerReference ?? t("account.notLinked")}
            />
          </Stack>
          {bound ? null : (
            <Alert severity="info" sx={{ mt: 2 }}>
              <Typography variant="subtitle2">{t("auth.pendingTitle")}</Typography>
              <Typography variant="body2">{t("auth.pendingBody")}</Typography>
            </Alert>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
