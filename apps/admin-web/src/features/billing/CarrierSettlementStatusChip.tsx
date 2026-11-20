import { Chip } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { CarrierSettlementStatus } from "@logistics/api-client";

const COLORS: Record<CarrierSettlementStatus, "default" | "warning" | "info" | "success" | "error"> = {
  PENDING: "warning",
  APPROVED: "info",
  PAID: "success",
  DISPUTED: "error",
};

export default function CarrierSettlementStatusChip({
  status,
}: {
  status: CarrierSettlementStatus;
}) {
  const { t } = useTranslation();
  return (
    <Chip
      size="small"
      variant="outlined"
      color={COLORS[status]}
      label={t(`billing.settlementStatus.${status}`)}
    />
  );
}
