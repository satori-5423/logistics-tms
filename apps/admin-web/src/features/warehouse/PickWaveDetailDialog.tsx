import {
  Button,
  Chip,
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
import { useTranslation } from "react-i18next";
import type { PickWaveDetail } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { StatusChip } from "@logistics/ui-kit";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import {
  allowedPickWaveActions,
  pickWaveStatusColor,
  shipmentLabel,
  type PickWaveAction,
} from "./pickwaves.ts";

export interface PickWaveDetailDialogProps {
  open: boolean;
  wave: PickWaveDetail | null;
  warehouseName: string;
  loading: boolean;
  error: unknown;
  busy: boolean;
  canWrite: boolean;
  onClose: () => void;
  onAction: (action: PickWaveAction) => void;
}

const ACTION_LABEL_KEYS: Record<PickWaveAction, string> = {
  start: "warehouse.pickWaves.start",
  complete: "warehouse.pickWaves.complete",
  cancel: "warehouse.pickWaves.cancel",
};

/** Shipment and aggregated item views for one wave, with its legal transitions. */
export default function PickWaveDetailDialog({
  open,
  wave,
  warehouseName,
  loading,
  error,
  busy,
  canWrite,
  onClose,
  onAction,
}: PickWaveDetailDialogProps) {
  const { t, i18n } = useTranslation();

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{t("warehouse.pickWaves.detailTitle")}</DialogTitle>
      <DialogContent>
        {error ? (
          <ErrorBlock error={error} />
        ) : loading ? (
          <LoadingBlock height={140} />
        ) : wave === null ? null : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
              <Chip
                size="small"
                color={pickWaveStatusColor(wave.status)}
                label={t(`warehouse.pickWaves.status.${wave.status}`)}
              />
              <Typography variant="body2">{warehouseName}</Typography>
              <Typography variant="body2">
                {t("warehouse.pickWaves.shipmentCount", { count: wave.shipmentCount })}
              </Typography>
            </Stack>
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
              <Typography variant="caption" color="text.secondary">
                {t("warehouse.pickWaves.created")}: {formatDateTime(wave.createdAt, { locale: i18n.language })}
              </Typography>
              {wave.startedAt ? (
                <Typography variant="caption" color="text.secondary">
                  {t("warehouse.pickWaves.started")}: {formatDateTime(wave.startedAt, { locale: i18n.language })}
                </Typography>
              ) : null}
              {wave.completedAt ? (
                <Typography variant="caption" color="text.secondary">
                  {t("warehouse.pickWaves.completed")}: {formatDateTime(wave.completedAt, { locale: i18n.language })}
                </Typography>
              ) : null}
              {wave.cancelledAt ? (
                <Typography variant="caption" color="text.secondary">
                  {t("warehouse.pickWaves.cancelled")}: {formatDateTime(wave.cancelledAt, { locale: i18n.language })}
                </Typography>
              ) : null}
            </Stack>

            {canWrite && allowedPickWaveActions(wave.status).length > 0 ? (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {allowedPickWaveActions(wave.status).map((action) => (
                  <Button
                    key={action}
                    variant={action === "cancel" ? "outlined" : "contained"}
                    color={action === "cancel" ? "error" : "primary"}
                    disabled={busy}
                    onClick={() => onAction(action)}
                  >
                    {t(ACTION_LABEL_KEYS[action])}
                  </Button>
                ))}
              </Stack>
            ) : null}

            <Divider />
            <Stack spacing={1}>
              <Typography variant="subtitle2">{t("warehouse.pickWaves.shipments")}</Typography>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("warehouse.pickWaves.shipment")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.shipmentStatus")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.lines")}</TableCell>
                    <TableCell>{t("warehouse.quantity")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.picked")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.packed")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {wave.shipments.map((shipment) => (
                    <TableRow key={shipment.id}>
                      <TableCell>{shipmentLabel(shipment)}</TableCell>
                      <TableCell>
                        <StatusChip status={shipment.status} />
                      </TableCell>
                      <TableCell>{shipment.lineCount}</TableCell>
                      <TableCell>{shipment.quantity}</TableCell>
                      <TableCell>{shipment.pickedQuantity}</TableCell>
                      <TableCell>{shipment.packedQuantity}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Stack>

            <Stack spacing={1}>
              <Typography variant="subtitle2">{t("warehouse.pickWaves.pickList")}</Typography>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("warehouse.item")}</TableCell>
                    <TableCell>{t("warehouse.quantity")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.picked")}</TableCell>
                    <TableCell>{t("warehouse.pickWaves.packed")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {wave.items.map((item) => (
                    <TableRow key={item.itemId}>
                      <TableCell>{item.itemName}</TableCell>
                      <TableCell>{item.quantity}</TableCell>
                      <TableCell>{item.pickedQuantity}</TableCell>
                      <TableCell>{item.packedQuantity}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Stack>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("warehouse.pickWaves.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
