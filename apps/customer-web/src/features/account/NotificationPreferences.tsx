import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  FormControlLabel,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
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
              const draft = drafts[item.type];
              const saving = savingType === item.type;
              const dirty = isPreferenceDirty(item, draft);
              return (
                <Box
                  key={item.type}
                  sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
                >
                  <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={{ xs: 0.5, sm: 1.5 }}
                    alignItems={{ xs: "flex-start", sm: "center" }}
                    flexWrap="wrap"
                    useFlexGap
                  >
                    <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 160, fontWeight: 500 }}>
                      {t(`account.notificationTypes.${item.type}`, { defaultValue: item.type })}
                    </Typography>
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={draft?.in_app ?? item.in_app}
                          disabled={saving}
                          onChange={(event) => setChannel(item.type, "in_app", event.target.checked)}
                        />
                      }
                      label={t("account.inApp")}
                    />
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={draft?.email ?? item.email}
                          disabled={saving}
                          onChange={(event) => setChannel(item.type, "email", event.target.checked)}
                        />
                      }
                      label={t("account.email")}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => void save(item)}
                      disabled={!dirty || saving}
                    >
                      {saving ? t("account.saving") : t("actions.save")}
                    </Button>
                  </Stack>
                </Box>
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
