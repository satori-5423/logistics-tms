import { useState } from "react";
import { Box, Button, Card, CardContent, Divider, Stack, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import ExpenseList from "./ExpenseList.tsx";
import ReportExpenseDialog from "./ReportExpenseDialog.tsx";

export default function ExpensesSection({ waybillNo }: { waybillNo: string }) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [reporting, setReporting] = useState(false);

  const expenses = useQuery({
    queryKey: ["driver", "waybill", waybillNo, "expenses"],
    queryFn: () => api.driver.expenses(waybillNo),
  });

  return (
    <Card>
      <CardContent>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          alignItems={{ xs: "flex-start", sm: "center" }}
          justifyContent="space-between"
          sx={{ mb: 2 }}
        >
          <Typography variant="subtitle2">{t("tasks.expenses")}</Typography>
          <Button variant="outlined" size="small" onClick={() => setReporting(true)}>
            {t("tasks.reportExpense")}
          </Button>
        </Stack>
        <Divider sx={{ mb: 2 }} />

        <Box>
          {expenses.isLoading ? (
            <LoadingBlock height={120} />
          ) : expenses.isError ? (
            <ErrorBlock error={expenses.error} />
          ) : (
            <ExpenseList items={expenses.data?.items ?? []} />
          )}
        </Box>

        {reporting ? (
          <ReportExpenseDialog
            waybillNo={waybillNo}
            onClose={() => setReporting(false)}
            onCreated={() => {
              setReporting(false);
              void queryClient.invalidateQueries({
                queryKey: ["driver", "waybill", waybillNo, "expenses"],
              });
            }}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
