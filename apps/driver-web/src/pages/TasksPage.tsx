import { useState } from "react";
import { Chip, IconButton, Stack, Tooltip } from "@mui/material";
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import RefreshIcon from "@mui/icons-material/Refresh";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "../components.tsx";
import { useOfflineQueue } from "../features/offline/OfflineQueueContext.tsx";
import PullToRefresh from "../features/tasks/PullToRefresh.tsx";
import ScanTaskDialog from "../features/tasks/ScanTaskDialog.tsx";
import TaskCard from "../features/tasks/TaskCard.tsx";

export default function TasksPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();
  const { pendingCount, syncNow } = useOfflineQueue();
  const [scanning, setScanning] = useState(false);

  const tasks = useQuery({
    queryKey: ["driver", "waybills"],
    queryFn: () => api.driver.waybills(),
  });

  const items = tasks.data?.items ?? [];

  function refresh() {
    void syncNow();
    void tasks.refetch();
  }

  return (
    <Page
      title={t("tasks.title")}
      subtitle={t("tasks.subtitle")}
      actions={
        <Stack direction="row" spacing={1} alignItems="center">
          {pendingCount > 0 ? (
            <Chip size="small" color="warning" label={t("offline.pending", { count: pendingCount })} />
          ) : null}
          <Tooltip title={t("tasks.scanAction")}>
            <IconButton aria-label={t("tasks.scanAction")} onClick={() => setScanning(true)}>
              <QrCodeScannerIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("tasks.refresh")}>
            <IconButton aria-label={t("tasks.refresh")} onClick={refresh}>
              <RefreshIcon />
            </IconButton>
          </Tooltip>
        </Stack>
      }
    >
      <PullToRefresh onRefresh={refresh}>
        {tasks.isLoading ? (
          <LoadingBlock />
        ) : tasks.isError ? (
          <ErrorBlock error={tasks.error} />
        ) : items.length === 0 ? (
          <EmptyBlock title={t("tasks.empty")} />
        ) : (
          <Stack spacing={1.5}>
            {items.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                onOpen={(value) =>
                  void navigate({
                    to: "/tasks/$waybillNo",
                    params: { waybillNo: value.waybillNo },
                  })
                }
              />
            ))}
          </Stack>
        )}
      </PullToRefresh>
      <ScanTaskDialog
        open={scanning}
        tasks={items}
        onClose={() => setScanning(false)}
        onOpenTask={(task) => {
          setScanning(false);
          void navigate({
            to: "/tasks/$waybillNo",
            params: { waybillNo: task.waybillNo },
          });
        }}
      />
    </Page>
  );
}
