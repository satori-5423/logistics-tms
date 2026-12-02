import { IconButton, Stack, Tooltip } from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "../components.tsx";
import PullToRefresh from "../features/tasks/PullToRefresh.tsx";
import TaskCard from "../features/tasks/TaskCard.tsx";

export default function TasksPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const navigate = useNavigate();

  const tasks = useQuery({
    queryKey: ["driver", "waybills"],
    queryFn: () => api.driver.waybills(),
  });

  const items = tasks.data?.items ?? [];

  return (
    <Page
      title={t("tasks.title")}
      subtitle={t("tasks.subtitle")}
      actions={
        <Tooltip title={t("tasks.refresh")}>
          <IconButton aria-label={t("tasks.refresh")} onClick={() => void tasks.refetch()}>
            <RefreshIcon />
          </IconButton>
        </Tooltip>
      }
    >
      <PullToRefresh onRefresh={() => void tasks.refetch()}>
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
    </Page>
  );
}
