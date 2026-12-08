import { Alert, Box, CircularProgress } from "@mui/material";
import { useTranslation } from "react-i18next";

export function LoadingBlock({ height = 240 }: { height?: number }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ height, display: "flex", gap: 2, alignItems: "center", justifyContent: "center" }}>
      <CircularProgress size={22} />
      <span>{t("common.loading")}</span>
    </Box>
  );
}

export function ErrorBlock({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const message = error instanceof Error ? error.message : String(error);
  return <Alert severity="error">{`${t("common.error")}: ${message}`}</Alert>;
}
