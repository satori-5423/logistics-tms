import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { useTranslation } from "react-i18next";
import type { InvoiceDetail, Money, StatementDetail } from "@logistics/contracts";
import { formatDateTime, formatMoney } from "@logistics/i18n";
import { StatusChip } from "@logistics/ui-kit";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { periodLabel } from "./labels.ts";

export interface BillingDetailDialogProps {
  title: string;
  detail: InvoiceDetail | StatementDetail | undefined;
  loading: boolean;
  error: unknown;
  downloading: boolean;
  onClose: () => void;
  onDownload: () => void;
}

function Total({ amount }: { amount: Money }) {
  const { i18n } = useTranslation();
  return <>{formatMoney(amount, { locale: i18n.language })}</>;
}

export default function BillingDetailDialog({
  title,
  detail,
  loading,
  error,
  downloading,
  onClose,
  onDownload,
}: BillingDetailDialogProps) {
  const { t, i18n } = useTranslation();

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        {loading ? (
          <LoadingBlock height={200} />
        ) : error ? (
          <ErrorBlock error={error} />
        ) : detail ? (
          <Stack spacing={2}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={{ xs: 1, sm: 4 }}>
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("billing.period")}
                </Typography>
                <Typography variant="body2">
                  {periodLabel(detail.periodStart, detail.periodEnd, i18n.language)}
                </Typography>
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("billing.status")}
                </Typography>
                <StatusChip status={detail.status} />
              </Stack>
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("billing.total")}
                </Typography>
                <Typography variant="body2">
                  <Total amount={detail.totalAmount} />
                </Typography>
              </Stack>
            </Stack>
            <Divider />
            <Typography variant="subtitle2">{t("billing.lines")}</Typography>
            {detail.lines.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("billing.noLines")}
              </Typography>
            ) : (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("billing.description")}</TableCell>
                    <TableCell>{t("billing.waybill")}</TableCell>
                    <TableCell align="right">{t("billing.amount")}</TableCell>
                    <TableCell align="right">{t("billing.createdAt")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {detail.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{line.waybillNo ?? "-"}</TableCell>
                      <TableCell align="right">{formatMoney(line.amount, { locale: i18n.language })}</TableCell>
                      <TableCell align="right">
                        {formatDateTime(line.chargeCreatedAt, { locale: i18n.language })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Stack>
        ) : (
          <Alert severity="info">{t("billing.noLines")}</Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("billing.close")}</Button>
        <Button
          onClick={onDownload}
          disabled={!detail || downloading}
          startIcon={<DownloadIcon />}
          variant="contained"
        >
          {t("billing.downloadCsv")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
