import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { FreightQuote } from "@logistics/contracts";
import { formatMoney } from "@logistics/i18n";

export type FreightPreviewStatus = "idle" | "loading" | "ready" | "error";

export interface FreightPreviewProps {
  status: FreightPreviewStatus;
  quote: FreightQuote | null;
  canDownloadQuote: boolean;
  downloadQuotePending: boolean;
  downloadQuoteError: boolean;
  onDownloadQuote: () => void;
}

const TITLE_ID = "order-freight-preview-label";

/** Estimated freight block; the live region only carries settled results. */
export default function FreightPreview({
  status,
  quote,
  canDownloadQuote,
  downloadQuotePending,
  downloadQuoteError,
  onDownloadQuote,
}: FreightPreviewProps) {
  const { t, i18n } = useTranslation();

  return (
    <Box
      sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}
      aria-labelledby={TITLE_ID}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        justifyContent="space-between"
        alignItems={{ xs: "flex-start", sm: "center" }}
        flexWrap="wrap"
        useFlexGap
      >
        <Typography id={TITLE_ID} variant="subtitle2">
          {t("orders.form.estimatedFreight")}
        </Typography>
        {status === "loading" ? (
          <Typography variant="body2" color="text.secondary" aria-hidden="true">
            {t("orders.form.previewLoading")}
          </Typography>
        ) : null}
        {status === "idle" ? (
          <Typography variant="body2" color="text.secondary" aria-hidden="true">
            -
          </Typography>
        ) : null}
        <Box
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-labelledby={TITLE_ID}
        >
          {status === "error" ? (
            <Typography variant="body2" color="text.secondary">
              {t("orders.form.previewUnavailable")}
            </Typography>
          ) : status !== "loading" && quote ? (
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
              <Typography variant="h6">
                {formatMoney(quote.amount, { locale: i18n.language })}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t(`orders.form.previewBasis.${quote.basis}`)} / {quote.billableQuantity}
              </Typography>
              {quote.minimumApplied ? (
                <Chip size="small" label={t("orders.form.previewMinimumApplied")} />
              ) : null}
            </Stack>
          ) : null}
        </Box>
        <Button
          size="small"
          variant="outlined"
          disabled={!canDownloadQuote || downloadQuotePending}
          onClick={onDownloadQuote}
        >
          {downloadQuotePending
            ? t("orders.form.downloadQuoteLoading")
            : t("orders.form.downloadQuote")}
        </Button>
      </Stack>
      {downloadQuoteError ? (
        <Typography variant="caption" color="error" sx={{ mt: 1, display: "block" }}>
          {t("orders.form.downloadQuoteFailed")}
        </Typography>
      ) : null}
    </Box>
  );
}
