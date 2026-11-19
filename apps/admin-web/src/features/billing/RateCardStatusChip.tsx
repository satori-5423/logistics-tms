import { Chip } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { RateCardStatus } from "@logistics/contracts";

const COLORS: Record<RateCardStatus, "default" | "warning" | "info" | "success"> = {
  DRAFT: "default",
  PENDING_APPROVAL: "warning",
  APPROVED: "info",
  ACTIVE: "success",
  ARCHIVED: "default",
};

export default function RateCardStatusChip({ status }: { status: RateCardStatus }) {
  const { t } = useTranslation();
  return (
    <Chip
      size="small"
      variant="outlined"
      color={COLORS[status]}
      label={t(`billing.rateCardStatus.${status}`)}
    />
  );
}
