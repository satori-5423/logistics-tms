import { Alert, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import AddressBook from "../features/account/AddressBook.tsx";
import ApiKeys from "../features/account/ApiKeys.tsx";
import NotificationPreferences from "../features/account/NotificationPreferences.tsx";
import TeamUsers from "../features/account/TeamUsers.tsx";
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
  const { api, principal } = useAuth();
  const summary = principal ? accountSummary(principal) : null;
  const bound = summary?.binding === "bound";

  const customer = useQuery({
    queryKey: ["my-customer"],
    queryFn: async () => (await api.auth.me()).customer,
    enabled: bound,
  });

  if (!principal || !summary) return null;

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
            {bound && customer.data ? (
              <>
                <Field label={t("account.customerCode")} value={customer.data.code} />
                <Field label={t("account.customerName")} value={customer.data.name} />
              </>
            ) : null}
          </Stack>
          {bound ? null : (
            <Alert severity="info" sx={{ mt: 2 }}>
              <Typography variant="subtitle2">{t("auth.pendingTitle")}</Typography>
              <Typography variant="body2">{t("auth.pendingBody")}</Typography>
            </Alert>
          )}
        </CardContent>
      </Card>

      {bound ? <AddressBook /> : null}
      {bound ? <ApiKeys /> : null}
      {bound ? <TeamUsers /> : null}
      <NotificationPreferences />
    </Page>
  );
}
