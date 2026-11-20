import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@logistics/i18n";
import { EmptyState } from "@logistics/ui-kit";
import type { InboxNotification } from "./inbox.ts";

export interface NotificationListProps {
  items: InboxNotification[];
  busyId: string | null;
  onMarkRead: (notification: InboxNotification) => void;
}

export default function NotificationList({ items, busyId, onMarkRead }: NotificationListProps) {
  const { t, i18n } = useTranslation();

  if (items.length === 0) {
    return <EmptyState title={t("notifications.empty")} minHeight={160} />;
  }

  return (
    <Stack spacing={1}>
      {items.map((notification) => {
        const unread = notification.readAt === null;
        return (
          <Box
            key={notification.id}
            sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
          >
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems={{ xs: "flex-start", sm: "center" }}
              flexWrap="wrap"
              useFlexGap
            >
              <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle2" sx={{ fontWeight: unread ? 700 : 500 }}>
                    {notification.title}
                  </Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    label={t(`notifications.types.${notification.type}`, {
                      defaultValue: notification.type,
                    })}
                  />
                  {unread ? <Chip size="small" color="primary" label={t("notifications.new")} /> : null}
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {notification.body}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {formatDateTime(notification.createdAt, { locale: i18n.language })}
                </Typography>
              </Box>
              {unread ? (
                <Button
                  size="small"
                  variant="outlined"
                  disabled={busyId === notification.id}
                  onClick={() => onMarkRead(notification)}
                >
                  {t("notifications.markRead")}
                </Button>
              ) : null}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
