import { Box, Button, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { NotificationDraft } from "./preferences.ts";

export interface PreferenceRowProps {
  typeLabel: string;
  draft: NotificationDraft;
  saving: boolean;
  dirty: boolean;
  onToggle: (channel: keyof NotificationDraft, value: boolean) => void;
  onSave: () => void;
}

export default function PreferenceRow({
  typeLabel,
  draft,
  saving,
  dirty,
  onToggle,
  onSave,
}: PreferenceRowProps) {
  const { t } = useTranslation();
  const inAppLabel = t("account.toggleInApp", { event: typeLabel });
  const emailLabel = t("account.toggleEmail", { event: typeLabel });

  return (
    <Box sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={{ xs: 0.5, sm: 1.5 }}
        alignItems={{ xs: "flex-start", sm: "center" }}
        flexWrap="wrap"
        useFlexGap
      >
        <Typography variant="body2" sx={{ flexGrow: 1, minWidth: 160, fontWeight: 500 }}>
          {typeLabel}
        </Typography>
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={draft.in_app}
              disabled={saving}
              onChange={(event) => onToggle("in_app", event.target.checked)}
              slotProps={{ input: { "aria-label": inAppLabel } }}
            />
          }
          label={t("account.inApp")}
        />
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={draft.email}
              disabled={saving}
              onChange={(event) => onToggle("email", event.target.checked)}
              slotProps={{ input: { "aria-label": emailLabel } }}
            />
          }
          label={t("account.email")}
        />
        <Button size="small" variant="outlined" onClick={onSave} disabled={!dirty || saving}>
          {saving ? t("account.saving") : t("actions.save")}
        </Button>
      </Stack>
    </Box>
  );
}
