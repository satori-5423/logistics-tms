import { useTranslation } from "react-i18next";
import type { SurchargeRule } from "@logistics/api-client";
import { formatMoney } from "./format.ts";
import { formatPercentBp } from "./surcharges.ts";

export default function SurchargeValue({ rule }: { rule: SurchargeRule }) {
  const { t, i18n } = useTranslation();
  if (rule.kind === "FIXED") return <>{rule.amount ? formatMoney(rule.amount) : "-"}</>;
  if (rule.indexName) return <>{t("billing.indexValue", { name: rule.indexName })}</>;
  return <>{formatPercentBp(rule.percentBp, i18n.language) ?? "-"}</>;
}
