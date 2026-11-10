import DownloadIcon from "@mui/icons-material/Download";
import VisibilityIcon from "@mui/icons-material/Visibility";
import { IconButton, Stack, Tooltip } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Invoice } from "@logistics/contracts";

export interface InvoiceRowActionsProps {
  invoice: Invoice;
  onView: (invoice: Invoice) => void;
  onExport: (invoice: Invoice) => void;
}

export default function InvoiceRowActions({ invoice, onView, onExport }: InvoiceRowActionsProps) {
  const { t } = useTranslation();
  return (
    <Stack direction="row" spacing={0}>
      <Tooltip title={t("billing.view")}>
        <IconButton
          size="small"
          aria-label={t("billing.view")}
          onClick={(event) => {
            event.stopPropagation();
            onView(invoice);
          }}
        >
          <VisibilityIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip title={t("billing.exportCsv")}>
        <IconButton
          size="small"
          aria-label={t("billing.exportCsv")}
          onClick={(event) => {
            event.stopPropagation();
            onExport(invoice);
          }}
        >
          <DownloadIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}
