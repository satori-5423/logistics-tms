import { Alert, Box, Button, Card, CardContent, Stack, Tooltip, Typography } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GridColDef } from "@mui/x-data-grid";
import type { Charge } from "@logistics/contracts";
import { formatDateTime, formatMoney } from "@logistics/i18n";
import { DataTable, EmptyState, Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import { isForbiddenError } from "../features/billing/errors.ts";

export default function BillingPage() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const bound = Boolean(principal?.customerId);

  const charges = useQuery({
    queryKey: ["my-charges"],
    queryFn: () => api.charges.list(),
    enabled: bound,
  });

  const columns: GridColDef<Charge>[] = [
    { field: "description", headerName: t("billing.description"), flex: 1, minWidth: 200 },
    {
      field: "waybillNo",
      headerName: t("billing.waybill"),
      width: 180,
      valueGetter: (_value, row) => row.waybillNo ?? "-",
    },
    {
      field: "amount",
      headerName: t("billing.amount"),
      width: 160,
      valueGetter: (_value, row) => formatMoney(row.amount, { locale: i18n.language }),
    },
    {
      field: "createdAt",
      headerName: t("billing.createdAt"),
      width: 200,
      valueGetter: (_value, row) => formatDateTime(row.createdAt, { locale: i18n.language }),
    },
  ];

  return (
    <Page title={t("billing.title")} subtitle={t("billing.subtitle")}>
      {bound ? null : (
        <Alert severity="info">
          <Typography variant="subtitle2">{t("auth.pendingTitle")}</Typography>
          <Typography variant="body2">{t("billing.pendingBody")}</Typography>
        </Alert>
      )}

      <Card>
        <CardContent>
          <Typography variant="subtitle1" gutterBottom>
            {t("billing.invoicesTitle")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t("billing.invoicePlaceholder")}
          </Typography>
          <Tooltip title={t("billing.comingSoon")}>
            <span>
              <Button variant="outlined" startIcon={<DownloadIcon />} disabled>
                {t("billing.downloadInvoice")}
              </Button>
            </span>
          </Tooltip>
        </CardContent>
      </Card>

      {!bound ? null : charges.isLoading ? (
        <LoadingBlock />
      ) : charges.isError ? (
        isForbiddenError(charges.error) ? (
          <Alert severity="info">{t("billing.notAvailable")}</Alert>
        ) : (
          <ErrorBlock error={charges.error} />
        )
      ) : (
        <Stack spacing={1}>
          <Box>
            <Typography variant="subtitle1">{t("billing.charges")}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t("billing.chargesHint")}
            </Typography>
          </Box>
          {(charges.data?.items ?? []).length === 0 ? (
            <Card>
              <EmptyState title={t("billing.empty")} />
            </Card>
          ) : (
            <DataTable rows={charges.data?.items ?? []} columns={columns} height={420} />
          )}
        </Stack>
      )}
    </Page>
  );
}
