import { Box, Button, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";

export interface ErrorViewProps {
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

function ErrorView({
  code,
  title,
  description,
  actionLabel,
  onAction,
}: ErrorViewProps & { code: string }) {
  return (
    <Box sx={{ minHeight: "50vh", display: "grid", placeItems: "center", p: 3, textAlign: "center" }}>
      <Stack spacing={2} alignItems="center">
        <Typography variant="overline" color="text.secondary">
          {code}
        </Typography>
        <Typography variant="h5" component="h1">
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 480 }}>
          {description}
        </Typography>
        {onAction ? (
          <Button variant="contained" onClick={onAction}>
            {actionLabel}
          </Button>
        ) : null}
      </Stack>
    </Box>
  );
}

export interface NotFoundViewProps extends ErrorViewProps {
  /** Navigate back to the dashboard or another safe landing page. */
  onHome?: () => void;
}

export function NotFoundView({ onHome, title, description, actionLabel }: NotFoundViewProps) {
  const { t } = useTranslation();
  return (
    <ErrorView
      code="404"
      title={title ?? t("errors.notFoundTitle")}
      description={description ?? t("errors.notFoundDescription")}
      actionLabel={actionLabel ?? t("errors.backToDashboard")}
      onAction={onHome}
    />
  );
}

export interface ServerErrorViewProps extends ErrorViewProps {
  onRetry?: () => void;
}

export function ServerErrorView({ onRetry, title, description, actionLabel }: ServerErrorViewProps) {
  const { t } = useTranslation();
  return (
    <ErrorView
      code="500"
      title={title ?? t("errors.serverErrorTitle")}
      description={description ?? t("errors.serverErrorDescription")}
      actionLabel={actionLabel ?? t("errors.retry")}
      onAction={onRetry}
    />
  );
}
