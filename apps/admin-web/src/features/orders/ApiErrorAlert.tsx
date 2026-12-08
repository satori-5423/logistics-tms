import { Alert, AlertTitle, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { errorCodeOf, errorMessageOf } from "./lib.ts";

/**
 * Shows the localized meaning of the API error code next to the raw server
 * message, because operators need the code when they report a failure.
 */
export default function ApiErrorAlert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const code = errorCodeOf(error);
  const label = code ? t(`orders.errors.${code}`, { defaultValue: code }) : null;
  return (
    <Alert severity="error">
      {code ? (
        <AlertTitle sx={{ mb: 0.5 }}>
          {label} <Typography component="span" variant="caption" color="text.secondary">{`(${code})`}</Typography>
        </AlertTitle>
      ) : null}
      <Stack spacing={0.25}>
        <Typography variant="body2">{errorMessageOf(error)}</Typography>
      </Stack>
    </Alert>
  );
}
