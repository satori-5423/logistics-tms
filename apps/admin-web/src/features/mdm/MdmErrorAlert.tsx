import { Alert, AlertTitle, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { errorCodeOf, errorMessageOf } from "./errors.ts";

/** Shows the localized meaning of an API error code next to the server message. */
export default function MdmErrorAlert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const code = errorCodeOf(error);
  return (
    <Alert severity="error">
      {code ? (
        <AlertTitle>
          {t(`mdm.errors.${code}`, { defaultValue: code })} ({code})
        </AlertTitle>
      ) : null}
      <Typography variant="body2">{errorMessageOf(error)}</Typography>
    </Alert>
  );
}
