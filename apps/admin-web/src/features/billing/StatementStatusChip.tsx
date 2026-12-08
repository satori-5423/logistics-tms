import { Chip } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { StatementStatus } from "@logistics/contracts";

export default function StatementStatusChip({ status }: { status: StatementStatus }) {
  const { t } = useTranslation();
  return (
    <Chip
      size="small"
      variant="outlined"
      color={status === "LOCKED" ? "success" : "warning"}
      label={t(`billing.statementStatus.${status}`)}
    />
  );
}
