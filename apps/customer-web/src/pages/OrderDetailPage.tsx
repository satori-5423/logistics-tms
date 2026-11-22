import { useState } from "react";
import { Alert, Button, Card, CardContent, Divider, Stack, Typography } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import OrderFormDialog from "../features/orders/OrderFormDialog.tsx";
import { canEditOrder, canReorder, canSubmitOrder } from "../features/orders/order-form.ts";
import { reorderInput } from "../features/orders/reorder.ts";
import PodList from "../features/tracking/PodList.tsx";
import TrackingTimeline from "../features/tracking/TrackingTimeline.tsx";

export default function OrderDetailPage() {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { orderId } = useParams({ from: "/orders/$orderId" });
  const [reordering, setReordering] = useState(false);
  const [reorderError, setReorderError] = useState<unknown>(null);
  const [editingDraft, setEditingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const order = useQuery({ queryKey: ["my-orders", orderId], queryFn: () => api.orders.get(orderId) });
  const tracking = useQuery({
    queryKey: ["public-tracking", order.data?.waybillNo],
    queryFn: () => api.tracking.publicGet(order.data!.waybillNo!),
    enabled: Boolean(order.data?.waybillNo),
    retry: false,
  });

  if (order.isLoading) return <LoadingBlock />;
  if (order.isError) return <ErrorBlock error={order.error} />;
  if (!order.data) return null;
  const data = order.data;

  async function reorder() {
    setReordering(true);
    setReorderError(null);
    try {
      const created = await api.customer.orders.create(
        reorderInput(data, t("orders.reorderRemark", { reference: data.reference })),
      );
      await queryClient.invalidateQueries({ queryKey: ["my-orders"] });
      void navigate({ to: "/orders/$orderId", params: { orderId: created.id } });
    } catch (value) {
      setReorderError(value);
    } finally {
      setReordering(false);
    }
  }

  async function submitDraft() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const updated = await api.customer.orders.submitDraft(data.id);
      queryClient.setQueryData(["my-orders", orderId], updated);
      await queryClient.invalidateQueries({ queryKey: ["my-orders"] });
    } catch (value) {
      setSubmitError(value);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Page
      title={`${t("orders.detailTitle")} ${data.reference}`}
      actions={
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {canEditOrder(data.status) ? (
            <Button variant="outlined" onClick={() => setEditingDraft(true)} disabled={submitting}>
              {t("orders.form.editDraftTitle")}
            </Button>
          ) : null}
          {canSubmitOrder(data.status) ? (
            <Button variant="contained" onClick={() => void submitDraft()} disabled={submitting}>
              {submitting ? t("orders.form.submitting") : t("orders.form.submitApproval")}
            </Button>
          ) : null}
          {principal?.customerId && data.lines.length > 0 && canReorder(data.status) ? (
            <Button variant="contained" onClick={() => void reorder()} disabled={reordering}>
              {reordering ? t("orders.reordering") : t("orders.reorder")}
            </Button>
          ) : null}
          <Button onClick={() => void navigate({ to: "/orders" })}>{t("actions.back")}</Button>
        </Stack>
      }
    >
      <Card>
        <CardContent>
          <Stack direction="row" spacing={4} flexWrap="wrap">
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.status")}
              </Typography>
              <StatusChip status={data.status} />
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
              <Typography>{data.waybillNo ?? "-"}</Typography>
            </Stack>
            <Stack>
              <Typography variant="caption" color="text.secondary">
                {t("orders.createdAt")}
              </Typography>
              <Typography>{new Date(data.createdAt).toLocaleString(i18n.language)}</Typography>
            </Stack>
          </Stack>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" gutterBottom>
            {t("orders.lines")}
          </Typography>
          <Stack spacing={1}>
            {data.lines.map((line) => (
              <Stack key={line.id} direction="row" justifyContent="space-between">
                <Typography variant="body2">{line.itemName}</Typography>
                <Typography variant="body2">
                  {t("orders.quantity")}: {line.quantity}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>

      {data.status === "PENDING_APPROVAL" ? (
        <Alert severity="info">
          <Typography variant="subtitle2">{t("orders.form.pendingTitle")}</Typography>
          <Typography variant="body2">{t("orders.form.pendingBody")}</Typography>
        </Alert>
      ) : null}
      {canEditOrder(data.status) && data.approvalNote ? (
        <Alert severity="warning">
          <Typography variant="subtitle2">{t("orders.form.rejectedTitle")}</Typography>
          <Typography variant="body2">{data.approvalNote}</Typography>
        </Alert>
      ) : null}

      {reorderError ? <ErrorBlock error={reorderError} /> : null}
      {submitError ? <ErrorBlock error={submitError} /> : null}

      <Card>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            {t("orders.tracking")}
          </Typography>
          {!data.waybillNo ? (
            <Typography variant="body2" color="text.secondary">
              {t("orders.noTracking")}
            </Typography>
          ) : (
            <TrackingTimeline
              events={tracking.data?.events}
              loading={tracking.isLoading}
              error={tracking.isError ? tracking.error : null}
            />
          )}
        </CardContent>
      </Card>

      {data.waybillNo ? <PodList waybillNo={data.waybillNo} /> : null}

      {editingDraft ? (
        <OrderFormDialog
          draft={data}
          onClose={() => setEditingDraft(false)}
          onSaved={(updated) => {
            setEditingDraft(false);
            queryClient.setQueryData(["my-orders", orderId], updated);
            void queryClient.invalidateQueries({ queryKey: ["my-orders"] });
          }}
        />
      ) : null}
    </Page>
  );
}
