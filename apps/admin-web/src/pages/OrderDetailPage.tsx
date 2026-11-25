import { useState } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  Snackbar,
  Stack,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { Order } from "@logistics/contracts";
import { Page, StatusChip } from "@logistics/ui-kit";
import { formatDateTime } from "@logistics/i18n";
import { hasPermission, useAuth } from "../auth.tsx";
import { LoadingBlock } from "../components.tsx";
import ApiErrorAlert from "../features/orders/ApiErrorAlert.tsx";
import BarcodeDialog from "../features/mdm/BarcodeDialog.tsx";
import CancelOrderDialog, { type CancelTarget } from "../features/orders/CancelOrderDialog.tsx";
import SplitOrderDialog from "../features/orders/SplitOrderDialog.tsx";
import RejectOrderDialog, { type RejectTarget } from "../features/orders/RejectOrderDialog.tsx";
import CreateReturnDialog from "../features/warehouse/CreateReturnDialog.tsx";
import OrderPriorityEditor from "../features/orders/OrderPriorityEditor.tsx";
import OrderTimeline from "../features/orders/OrderTimeline.tsx";
import {
  canApproveOrder,
  canRejectOrder,
  isForbidden,
  toRejectInput,
  type OrderAction,
  type SplitLineInput,
} from "../features/orders/lib.ts";

const ACTION_NOTICE_KEYS: Record<OrderAction, string> = {
  allocate: "orders.allocatedNotice",
  ship: "orders.shippedNotice",
  cancel: "orders.cancelledNotice",
  approve: "orders.approvedNotice",
};

export default function OrderDetailPage() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { orderId } = useParams({ from: "/orders/$orderId" });
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CancelTarget | null>(null);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<RejectTarget | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitResult, setSplitResult] = useState<Order | null>(null);

  const order = useQuery({ queryKey: ["orders", orderId], queryFn: () => api.orders.get(orderId) });
  const timeline = useQuery({
    queryKey: ["orders", orderId, "timeline"],
    queryFn: () => api.orders.timeline(orderId),
  });
  const tracking = useQuery({
    queryKey: ["tracking", order.data?.waybillNo],
    queryFn: () => api.tracking.get(order.data!.waybillNo!),
    enabled: Boolean(order.data?.waybillNo),
  });

  const action = useMutation({
    mutationFn: async (kind: OrderAction): Promise<unknown> => {
      if (kind === "allocate") return api.orders.allocate(orderId);
      if (kind === "ship") return api.orders.ship(orderId);
      if (kind === "approve") return api.orders.approve(orderId);
      return api.orders.cancel(orderId);
    },
    onSuccess: async (_result, kind) => {
      setCancelTarget(null);
      setNotice(ACTION_NOTICE_KEYS[kind]);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const reject = useMutation({
    mutationFn: (reason: string) => {
      const input = toRejectInput(reason);
      if (input === null) throw new Error("rejection reason is too long");
      return api.orders.reject(orderId, input);
    },
    onSuccess: async () => {
      setRejectTarget(null);
      setNotice("orders.rejectedNotice");
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  const split = useMutation({
    mutationFn: (lines: SplitLineInput[]) => api.orders.split(orderId, { lines }),
    onSuccess: async (result) => {
      setSplitOpen(false);
      setSplitResult(result.newOrder);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  if (order.isLoading) return <LoadingBlock />;
  if (order.isError) {
    return isForbidden(order.error) ? (
      <Alert severity="warning">{t("common.noPermission")}</Alert>
    ) : (
      <ApiErrorAlert error={order.error} />
    );
  }
  if (!order.data) return null;
  const data = order.data;

  return (
    <Page
      title={`${t("orders.detailTitle")} ${data.reference}`}
      actions={
        <Stack direction="row" spacing={1}>
          <Button onClick={() => void navigate({ to: "/orders" })}>{t("actions.back")}</Button>
          {data.status === "CREATED" ? (
            <Button variant="contained" disabled={action.isPending} onClick={() => action.mutate("allocate")}>
              {t("orders.allocate")}
            </Button>
          ) : null}
          {data.status === "ALLOCATED" ? (
            <Button variant="contained" disabled={action.isPending} onClick={() => action.mutate("ship")}>
              {t("orders.ship")}
            </Button>
          ) : null}
          {hasPermission(principal, "orders:write") && data.status === "CREATED" ? (
            <Button
              onClick={() => {
                split.reset();
                setSplitOpen(true);
              }}
            >
              {t("orders.split")}
            </Button>
          ) : null}
          {hasPermission(principal, "orders:write") && canApproveOrder(data) ? (
            <Button variant="contained" disabled={action.isPending} onClick={() => action.mutate("approve")}>
              {t("orders.approve")}
            </Button>
          ) : null}
          {hasPermission(principal, "orders:write") && canRejectOrder(data) ? (
            <Button
              color="error"
              disabled={reject.isPending}
              onClick={() => {
                reject.reset();
                setRejectTarget({ id: data.id, reference: data.reference });
              }}
            >
              {t("orders.reject")}
            </Button>
          ) : null}
          {hasPermission(principal, "warehouse:write") && data.lines.length > 0 ? (
            <Button onClick={() => setReturnOpen(true)}>{t("orders.returns.create")}</Button>
          ) : null}
          {data.status === "CREATED" || data.status === "ALLOCATED" ? (
            <Button
              color="error"
              disabled={action.isPending}
              onClick={() => {
                action.reset();
                setCancelTarget({ id: data.id, reference: data.reference });
              }}
            >
              {t("orders.cancelOrder")}
            </Button>
          ) : null}
        </Stack>
      }
    >
      {action.isError && !cancelTarget ? <ApiErrorAlert error={action.error} /> : null}
      {reject.isError && !rejectTarget ? <ApiErrorAlert error={reject.error} /> : null}
      {data.status === "DRAFT" && data.approvalNote ? (
        <Alert severity="warning">
          <AlertTitle>{t("orders.rejectionReasonTitle")}</AlertTitle>
          {data.approvalNote}
        </Alert>
      ) : null}
      <Card>
        <CardContent>
          <Stack direction="row" spacing={4} flexWrap="wrap">
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.status")}
              </Typography>
              <StatusChip status={data.status} />
            </Stack>
            <OrderPriorityEditor order={data} />
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.customer")}
              </Typography>
              <Typography>{data.customerName}</Typography>
            </Stack>
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.warehouse")}
              </Typography>
              <Typography>{data.warehouseName}</Typography>
            </Stack>
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.waybill")}
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography>{data.waybillNo ?? "-"}</Typography>
                {data.waybillNo ? (
                  <Button size="small" onClick={() => setBarcodeOpen(true)}>
                    {t("orders.barcode")}
                  </Button>
                ) : null}
              </Stack>
            </Stack>
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.createdAt")}
              </Typography>
              <Typography>{formatDateTime(data.createdAt, { locale: i18n.language })}</Typography>
            </Stack>
          </Stack>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" gutterBottom>
            {t("orders.lines")}
          </Typography>
          <Stack spacing={1}>
            {data.lines.map((line) => (
              <Stack key={line.id} direction="row" justifyContent="space-between">
                <Typography variant="body2">
                  {line.itemName}
                  {line.batch ? ` / ${line.batch}` : ""}
                </Typography>
                <Typography variant="body2">
                  {t("orders.quantity")}: {line.quantity}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>

      <OrderTimeline
        entries={timeline.data?.items ?? []}
        loading={timeline.isLoading}
        error={timeline.error}
      />

      <Card>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            {t("orders.tracking")}
          </Typography>
          {tracking.isError ? <ApiErrorAlert error={tracking.error} /> : null}
          {!data.waybillNo ? (
            <Typography variant="body2" color="text.secondary">
              {t("orders.noTracking")}
            </Typography>
          ) : tracking.isLoading ? (
            <LoadingBlock height={120} />
          ) : (
            <Stack spacing={1.5}>
              {(tracking.data?.events ?? []).map((event) => (
                <Stack key={event.id} direction="row" spacing={1.5} alignItems="flex-start">
                  <Box
                    sx={{
                      mt: 0.6,
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      flexShrink: 0,
                      bgcolor: event.status === "DELIVERED" ? "success.main" : "primary.main",
                    }}
                  />
                  <Box>
                    <Typography variant="body2">
                      {t(`status.${event.status}`, { defaultValue: event.status })}
                      {event.location ? ` - ${event.location}` : ""}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatDateTime(event.occurredAt, { locale: i18n.language })}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>

      <BarcodeDialog
        open={barcodeOpen}
        onClose={() => setBarcodeOpen(false)}
        title={t("orders.waybillBarcodeTitle")}
        heading={data.reference}
        label={t("orders.waybill")}
        value={data.waybillNo ?? ""}
      />

      <CreateReturnDialog order={returnOpen ? data : null} onClose={() => setReturnOpen(false)} />

      <SplitOrderDialog
        order={splitOpen ? data : null}
        pending={split.isPending}
        error={splitOpen ? split.error : undefined}
        onClose={() => setSplitOpen(false)}
        onConfirm={(lines) => split.mutate(lines)}
      />

      <RejectOrderDialog
        target={rejectTarget}
        pending={reject.isPending}
        error={rejectTarget && reject.isError ? reject.error : undefined}
        onClose={() => setRejectTarget(null)}
        onConfirm={(reason) => reject.mutate(reason)}
      />

      <CancelOrderDialog
        target={cancelTarget}
        pending={action.isPending}
        error={cancelTarget && action.isError ? action.error : undefined}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => action.mutate("cancel")}
      />

      <Snackbar
        open={splitResult !== null}
        autoHideDuration={6000}
        onClose={() => setSplitResult(null)}
        message={splitResult ? t("orders.splitSuccess", { reference: splitResult.reference }) : ""}
        action={
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              const target = splitResult;
              setSplitResult(null);
              if (target) {
                void navigate({ to: "/orders/$orderId", params: { orderId: target.id } });
              }
            }}
          >
            {t("orders.splitOpen")}
          </Button>
        }
      />

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </Page>
  );
}
