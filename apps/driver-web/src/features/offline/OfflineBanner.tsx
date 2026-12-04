import { Alert, Button, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useOfflineQueue } from "./OfflineQueueContext.tsx";

export default function OfflineBanner() {
  const { t } = useTranslation();
  const {
    offline,
    pendingCount,
    failedItems,
    syncing,
    lastSynced,
    syncNow,
    retryItem,
    removeItem,
    dismissLastSynced,
  } = useOfflineQueue();

  if (!offline && pendingCount === 0 && failedItems.length === 0 && lastSynced === 0) return null;

  return (
    <Stack spacing={1} sx={{ mb: 2 }} role="status" aria-live="polite">
      {lastSynced > 0 ? (
        <Alert
          severity="success"
          closeText={t("offline.dismiss")}
          onClose={dismissLastSynced}
        >
          {t("offline.syncedToast", { count: lastSynced })}
        </Alert>
      ) : null}

      {offline || pendingCount > 0 ? (
        <Alert
          severity={offline ? "warning" : "info"}
          action={
            offline ? undefined : (
              <Button
                size="small"
                color="inherit"
                onClick={() => void syncNow()}
                disabled={syncing}
              >
                {syncing ? t("offline.syncing") : t("offline.retryNow")}
              </Button>
            )
          }
        >
          <Typography variant="subtitle2">
            {offline ? t("offline.offline") : t("offline.pending", { count: pendingCount })}
          </Typography>
          <Typography variant="body2">
            {offline ? t("offline.offlineHint") : t("offline.pendingHint")}
          </Typography>
          {offline && pendingCount > 0 ? (
            <Typography variant="caption">
              {t("offline.pending", { count: pendingCount })}
            </Typography>
          ) : null}
        </Alert>
      ) : null}

      {failedItems.map((item) => (
        <Alert key={item.id} severity="error">
          <Typography variant="body2">
            {t("offline.failedItem", {
              waybillNo: item.payload.waybillNo,
              error: item.lastError ?? "-",
            })}
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              onClick={() => void retryItem(item.id)}
            >
              {t("offline.retry")}
            </Button>
            <Button size="small" color="inherit" onClick={() => void removeItem(item.id)}>
              {t("offline.remove")}
            </Button>
          </Stack>
        </Alert>
      ))}
    </Stack>
  );
}
