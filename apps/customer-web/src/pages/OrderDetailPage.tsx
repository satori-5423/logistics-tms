import { Box, Button, Card, CardContent, Divider, Stack, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page, StatusChip } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import PodList from "../features/tracking/PodList.tsx";

export default function OrderDetailPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();
  const { orderId } = useParams({ from: "/orders/$orderId" });

  const order = useQuery({ queryKey: ["my-orders", orderId], queryFn: () => api.orders.get(orderId) });
  const tracking = useQuery({
    queryKey: ["tracking", order.data?.waybillNo],
    queryFn: () => api.tracking.get(order.data!.waybillNo!),
    enabled: Boolean(order.data?.waybillNo),
  });

  if (order.isLoading) return <LoadingBlock />;
  if (order.isError) return <ErrorBlock error={order.error} />;
  if (!order.data) return null;
  const data = order.data;

  return (
    <Page
      title={`${t("orders.detailTitle")} ${data.reference}`}
      actions={<Button onClick={() => void navigate({ to: "/orders" })}>{t("actions.back")}</Button>}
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

      <Card>
        <CardContent>
          <Typography variant="subtitle2" gutterBottom>
            {t("orders.tracking")}
          </Typography>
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
                      {new Date(event.occurredAt).toLocaleString(i18n.language)}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>

      {data.waybillNo ? <PodList waybillNo={data.waybillNo} /> : null}
    </Page>
  );
}
