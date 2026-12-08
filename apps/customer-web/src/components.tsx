import { Alert, Box, CircularProgress } from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatApiError, type ErrorKeyOverrides } from "./features/errors/messages.ts";

export function LoadingBlock({ height = 240 }: { height?: number }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ height, display: "flex", gap: 2, alignItems: "center", justifyContent: "center" }}>
      <CircularProgress size={22} />
      <span>{t("common.loading")}</span>
    </Box>
  );
}

export function ErrorBlock({ error, overrides }: { error: unknown; overrides?: ErrorKeyOverrides }) {
  const { t } = useTranslation();
  return <Alert severity="error">{formatApiError(error, (key) => t(key), overrides)}</Alert>;
}
