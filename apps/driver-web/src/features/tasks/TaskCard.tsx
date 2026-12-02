import { Card, CardContent, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DriverWaybill } from "@logistics/api-client";
import { formatDate } from "@logistics/i18n";
import { StatusChip } from "@logistics/ui-kit";

export interface TaskCardProps {
  task: DriverWaybill;
  onOpen: (task: DriverWaybill) => void;
}

export default function TaskCard({ task, onOpen }: TaskCardProps) {
  const { t, i18n } = useTranslation();
  return (
    <Card
      onClick={() => onOpen(task)}
      sx={{ cursor: "pointer", "&:active": { bgcolor: "action.hover" } }}
    >
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {task.waybillNo}
          </Typography>
          <StatusChip status={task.status} />
        </Stack>
        <Typography variant="body2" sx={{ mt: 1 }}>
          {task.originCity} - {task.destinationCity}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t("tasks.estimated")}:{" "}
          {task.estimatedDelivery
            ? formatDate(task.estimatedDelivery, { locale: i18n.language })
            : t("tasks.noEstimated")}
        </Typography>
      </CardContent>
    </Card>
  );
}
