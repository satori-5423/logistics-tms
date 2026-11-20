import { useState } from "react";
import { Box, Button } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../components.tsx";
import NotificationList from "../features/notifications/NotificationList.tsx";
import {
  sortByCreatedAtDesc,
  unreadCount,
  type InboxNotification,
} from "../features/notifications/inbox.ts";

export default function NotificationsPage() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const notifications = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.notifications.list(),
    retry: false,
  });

  const items = sortByCreatedAtDesc(notifications.data?.items ?? []);
  const unread = unreadCount(items);

  function updateCache(update: (notification: InboxNotification) => InboxNotification) {
    queryClient.setQueryData<{ items: InboxNotification[] }>(["notifications"], (data) =>
      data ? { items: data.items.map(update) } : data,
    );
  }

  async function markRead(notification: InboxNotification) {
    setBusyId(notification.id);
    setError(null);
    try {
      await api.notifications.markRead(notification.id);
      const readAt = new Date().toISOString();
      updateCache((item) => (item.id === notification.id ? { ...item, readAt } : item));
    } catch (value) {
      setError(value);
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    setMarkingAll(true);
    setError(null);
    try {
      await api.notifications.markAllRead();
      const readAt = new Date().toISOString();
      updateCache((item) => (item.readAt === null ? { ...item, readAt } : item));
    } catch (value) {
      setError(value);
    } finally {
      setMarkingAll(false);
    }
  }

  const title =
    unread > 0
      ? t("notifications.titleWithUnread", { count: unread })
      : t("notifications.title");

  return (
    <Page
      title={title}
      subtitle={t("notifications.subtitle")}
      actions={
        <Button
          variant="outlined"
          onClick={() => void markAllRead()}
          disabled={unread === 0 || markingAll || notifications.isLoading}
        >
          {t("notifications.markAllRead")}
        </Button>
      }
    >
      {error ? (
        <Box sx={{ mb: 2 }}>
          <ErrorBlock error={error} />
        </Box>
      ) : null}
      {notifications.isLoading ? (
        <LoadingBlock />
      ) : notifications.isError ? (
        <ErrorBlock error={notifications.error} />
      ) : (
        <NotificationList
          items={items}
          busyId={busyId}
          onMarkRead={(notification) => void markRead(notification)}
        />
      )}
    </Page>
  );
}
