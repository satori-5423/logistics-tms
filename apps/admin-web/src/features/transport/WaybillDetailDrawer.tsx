import type { ReactNode } from "react";
import CloseIcon from "@mui/icons-material/Close";
import { Alert, Box, Button, Divider, Drawer, IconButton, Stack, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Waybill } from "@logistics/contracts";
import { StatusChip } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { waybillDrawerZIndex } from "./bol.ts";
import CarrierScorecardSection from "./CarrierScorecardSection.tsx";
import DispatchMessagesSection from "./DispatchMessagesSection.tsx";
import DriverAssignmentSection from "./DriverAssignmentSection.tsx";
import { isForbidden } from "./errors.ts";
import PodSection from "./PodSection.tsx";
import TrackingRouteMap from "./TrackingRouteMap.tsx";
import TrackingEventForm from "./TrackingEventForm.tsx";
import TrackingTimeline from "./TrackingTimeline.tsx";

export interface WaybillDetailDrawerProps {
  waybill: Waybill | null;
  onClose: () => void;
  onOpenBol: (waybill: Waybill) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack spacing={0.25}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      {children}
    </Stack>
  );
}

export default function WaybillDetailDrawer({
  waybill,
  onClose,
  onOpenBol,
}: WaybillDetailDrawerProps) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const canRead = hasPermission(principal, "tracking:read");
  const canWrite = hasPermission(principal, "tracking:write");

  const tracking = useQuery({
    queryKey: ["tracking", waybill?.waybillNo],
    queryFn: () => api.tracking.get(waybill!.waybillNo),
    enabled: waybill !== null && canRead,
  });

  return (
    <>
      <Drawer
        anchor="right"
        open={waybill !== null}
        onClose={onClose}
        ModalProps={{ sx: { zIndex: (theme) => waybillDrawerZIndex(theme.zIndex.drawer) } }}
      >
        <Box sx={{ width: { xs: "100vw", sm: 640 }, p: 3 }}>
        {waybill ? (
          <>
            <Stack direction="row" alignItems="flex-start" spacing={1}>
              <Box sx={{ flexGrow: 1 }}>
                <Typography variant="h6">{t("transport.detailTitle")}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {waybill.waybillNo}
                </Typography>
              </Box>
              <Button
                size="small"
                variant="outlined"
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenBol(waybill);
                }}
              >
                {t("transport.bolOpen")}
              </Button>
              <IconButton aria-label={t("transport.close")} onClick={onClose} size="small">
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>

            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
              <Field label={t("transport.currentStatus")}>
                <Box>
                  <StatusChip status={waybill.status} />
                </Box>
              </Field>
              <Field label={t("transport.carrier")}>
                <Typography variant="body2">{waybill.carrierName}</Typography>
              </Field>
              <Field label={t("transport.route")}>
                <Typography variant="body2">
                  {t("transport.routeValue", {
                    origin: waybill.originCity,
                    destination: waybill.destinationCity,
                  })}
                </Typography>
              </Field>
              <Field label={t("transport.estimated")}>
                <Typography variant="body2">{waybill.estimatedDelivery ?? "-"}</Typography>
              </Field>
            </Stack>

            <DriverAssignmentSection waybill={waybill} />

            <DispatchMessagesSection waybillNo={waybill.waybillNo} />

            <Divider sx={{ my: 2.5 }} />

            <Typography variant="subtitle2" gutterBottom>
              {t("transport.carrierScorecard")}
            </Typography>
            <CarrierScorecardSection carrierId={waybill.carrierId} />

            <Divider sx={{ my: 2.5 }} />

            {!canRead ? (
              <Alert severity="info">{t("transport.trackingNoPermission")}</Alert>
            ) : tracking.isError ? (
              isForbidden(tracking.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={tracking.error} />
              )
            ) : tracking.isLoading ? (
              <LoadingBlock height={120} />
            ) : (
              <Stack spacing={2.5}>
                <Box>
                  <Typography variant="subtitle2" gutterBottom>
                    {t("transport.routeMapTitle")}
                  </Typography>
                  <TrackingRouteMap events={tracking.data?.events ?? []} />
                </Box>
                <Box>
                  <Typography variant="subtitle2" gutterBottom>
                    {t("transport.timeline")}
                  </Typography>
                  <TrackingTimeline events={tracking.data?.events ?? []} />
                </Box>
              </Stack>
            )}

            {canRead ? (
              <>
                <Divider sx={{ my: 2.5 }} />
                <PodSection waybillNo={waybill.waybillNo} canWrite={canWrite} />
              </>
            ) : null}

            <Divider sx={{ my: 2.5 }} />

            <Typography variant="subtitle2" gutterBottom>
              {t("transport.reportTitle")}
            </Typography>
            {canWrite ? (
              <>
                <Typography variant="caption" color="text.secondary">
                  {t("transport.reportHint")}
                </Typography>
                <Box sx={{ mt: 1.5 }}>
                  <TrackingEventForm key={waybill.waybillNo} waybillNo={waybill.waybillNo} />
                </Box>
              </>
            ) : (
              <Alert severity="info">{t("transport.reportNoPermission")}</Alert>
            )}
          </>
        ) : null}
        </Box>
      </Drawer>
    </>
  );
}
