import { Chip } from "@mui/material";
import { useTranslation } from "react-i18next";

type ChipColor = "default" | "primary" | "secondary" | "success" | "warning" | "error" | "info";

const COLORS: Record<string, ChipColor> = {
  CREATED: "default",
  ALLOCATED: "info",
  PICKED: "info",
  DISPATCHED: "primary",
  SHIPPED: "primary",
  PICKED_UP: "info",
  IN_TRANSIT: "primary",
  OUT_FOR_DELIVERY: "warning",
  DELIVERED: "success",
  CANCELLED: "default",
  EXCEPTION: "error",
};

export default function StatusChip({ status }: { status: string }) {
  const { t } = useTranslation();
  const label = t(`status.${status}`, { defaultValue: status });
  return <Chip size="small" label={label} color={COLORS[status] ?? "default"} variant="outlined" />;
}
