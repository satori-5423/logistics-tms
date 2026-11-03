import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { defaultAgingAsOf, fetchAllCustomers, formatAgingMoney, isForbidden, type AgingRow } from "./aging.ts";
import { customerLabel } from "./lookup.ts";

export default function AgingPanel() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const [asOf, setAsOf] = useState(() => defaultAgingAsOf());

  const aging = useQuery({
    queryKey: ["billing", "aging", asOf],
    queryFn: () => api.billing.aging(asOf || undefined),
    placeholderData: keepPreviousData,
  });
  const customers = useQuery({
    queryKey: ["customers", "all"],
    queryFn: () => fetchAllCustomers((query) => api.mdm.listCustomers(query)),
  });

  const rows = aging.data?.rows ?? [];
  const customerName = (customerId: string) => customerLabel(customers.data ?? [], customerId);

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          type="date"
          size="small"
          label={t("billing.asOf")}
          value={asOf}
          onChange={(event) => setAsOf(event.target.value)}
          slotProps={{ inputLabel: { shrink: true } }}
          sx={{ minWidth: 180 }}
        />
        <Button
          size="small"
          onClick={() => setAsOf(defaultAgingAsOf())}
          disabled={asOf === defaultAgingAsOf()}
        >
          {t("billing.agingToday")}
        </Button>
        {aging.data ? (
          <Typography variant="caption" color="text.secondary">
            {t("billing.agingNetDays", { days: aging.data.netDays })}
          </Typography>
        ) : null}
      </Stack>

      {aging.isError ? (
        isForbidden(aging.error) ? (
          <Alert severity="warning">{t("common.noPermission")}</Alert>
        ) : (
          <ErrorBlock error={aging.error} />
        )
      ) : aging.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState title={t("billing.agingEmpty")} description={t("billing.agingEmptyHint")} />
      ) : (
        <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
          <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 900 }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.customer")}</TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{t("billing.currency")}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {t("billing.aging0to30")}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {t("billing.aging31to60")}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {t("billing.aging61to90")}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {t("billing.agingOver90")}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {t("billing.total")}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row: AgingRow, index) => (
                  <TableRow key={`${row.customerId}-${row.currency}-${index}`}>
                    <TableCell>{customerName(row.customerId)}</TableCell>
                    <TableCell>{row.currency}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatAgingMoney(row.days0To30, row.currency, i18n.language)}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatAgingMoney(row.days31To60, row.currency, i18n.language)}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatAgingMoney(row.days61To90, row.currency, i18n.language)}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatAgingMoney(row.daysOver90, row.currency, i18n.language)}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {formatAgingMoney(row.total, row.currency, i18n.language)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </Stack>
  );
}
