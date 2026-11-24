import { Button, Card, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { SavedView } from "./saved-views.ts";

export interface SavedViewsListProps {
  views: readonly SavedView[];
  onApply: (view: SavedView) => void;
  onDelete: (view: SavedView) => void;
}

export default function SavedViewsList({ views, onApply, onDelete }: SavedViewsListProps) {
  const { t } = useTranslation();
  if (views.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t("reporting.savedViewsEmpty")}
      </Typography>
    );
  }
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      {views.map((view) => (
        <Card key={view.id} variant="outlined" sx={{ p: 1.25, minWidth: 0, maxWidth: "100%" }}>
          <Stack spacing={0.75}>
            <Typography variant="subtitle2" sx={{ wordBreak: "break-word" }}>
              {view.name}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t(`reporting.tabs.${view.tab}`)} - {view.from} - {view.to}
            </Typography>
            <Stack direction="row" spacing={0.5}>
              <Button size="small" onClick={() => onApply(view)}>
                {t("reporting.applyView")}
              </Button>
              <Button size="small" color="inherit" onClick={() => onDelete(view)}>
                {t("reporting.deleteView")}
              </Button>
            </Stack>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}
