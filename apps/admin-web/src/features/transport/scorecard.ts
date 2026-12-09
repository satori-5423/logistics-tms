import { formatNumber } from "@logistics/i18n";
import type { ApiClient } from "@logistics/api-client";

export type CarrierScorecard = Awaited<ReturnType<ApiClient["tracking"]["scorecard"]>>;

export type ContractState = "none" | "active" | "inactive";

export function formatTransitHours(hours: number | null, locale: string): string | null {
  if (hours === null) return null;
  return formatNumber(hours, { locale, maximumFractionDigits: 1 });
}

export function contractState(
  scorecard: Pick<CarrierScorecard, "contractNo" | "contractActive">,
): ContractState {
  if (!scorecard.contractNo) return "none";
  return scorecard.contractActive ? "active" : "inactive";
}
