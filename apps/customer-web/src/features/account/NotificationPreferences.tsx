import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Card,
  CardContent,
  Stack,
  Typography,
} from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import PreferenceRow from "./PreferenceRow.tsx";
import {
  isPreferenceDirty,
  preferencesToDrafts,
  type NotificationDraft,
  type NotificationPreference,
} from "./preferences.ts";

type Channel = keyof NotificationDraft;

export default function NotificationPreferences() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, NotificationDraft>>({});
  const [savingType, setSavingType] = useState<string | null>(null);
  const [savedType, setSavedType] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const preferences = useQuery({
    queryKey: ["notification-preferences"],
    queryFn: () => api.notifications.preferences(),
  });

  useEffect(() => {
    if (preferences.data) setDrafts(preferencesToDrafts(preferences.data.items));
  }, [preferences.data]);

  function setChannel(type: string, channel: Channel, value: boolean) {
    setSavedType(null);
    setDrafts((current) => ({
      ...current,
      [type]: { ...(current[type] ?? { in_app: true, email: true }), [channel]: value },
    }));
  }

  async function save(item: NotificationPreference) {
    const draft = drafts[item.type];
    if (!draft) return;
    setSavingType(item.type);
    setSavedType(null);
    setError(null);
    try {
      const updated = await api.notifications.updatePreference(item.type, draft);
      queryClient.setQueryData<{ items: NotificationPreference[] }>(
        ["notification-preferences"],
        (data) =>
          data
            ? { items: data.items.map((entry) => (entry.type === item.type ? updated : entry)) }
            : data,
      );
      setSavedType(item.type);
    } catch (value) {
      setError(value);
    } finally {
      setSavingType(null);
    }
  }

  const items = preferences.data?.items ?? [];

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle1" gutterBottom>
          {t("account.notificationsTitle")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t("account.notificationsHint")}
        </Typography>

        {preferences.isLoading ? (
          <LoadingBlock height={120} />
        ) : preferences.isError ? (
          <ErrorBlock error={preferences.error} />
        ) : items.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t("account.noNotifiableEvents")}
          </Typography>
        ) : (
          <Stack spacing={1}>
            {items.map((item) => {
              const draft = drafts[item.type] ?? { in_app: item.in_app, email: item.email };
              return (
                <PreferenceRow
                  key={item.type}
                  typeLabel={t(`account.notificationTypes.${item.type}`, { defaultValue: item.type })}
                  draft={draft}
                  saving={savingType === item.type}
                  dirty={isPreferenceDirty(item, draft)}
                  onToggle={(channel, value) => setChannel(item.type, channel, value)}
                  onSave={() => void save(item)}
                />
              );
            })}
          </Stack>
        )}

        {savedType ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            {t("account.notificationSaved")}
          </Alert>
        ) : null}
        {error ? (
          <Box sx={{ mt: 2 }}>
            <ErrorBlock error={error} />
          </Box>
        ) : null}
      </CardContent>
    </Card>
  );
}
