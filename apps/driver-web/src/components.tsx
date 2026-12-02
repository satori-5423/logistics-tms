import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import { ApiError } from "@logistics/api-client";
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
  const code = error instanceof ApiError ? error.code : null;
  return (
    <Alert severity="error">
      <Typography variant="body2">{t("common.error")}</Typography>
      {code ? (
        <Typography variant="caption" color="text.secondary">
          {code}
        </Typography>
      ) : null}
    </Alert>
  );
}

export function EmptyBlock({ title }: { title: string }) {
  return (
    <Box sx={{ py: 6, textAlign: "center" }}>
      <Typography variant="body2" color="text.secondary">
        {title}
      </Typography>
    </Box>
  );
}
