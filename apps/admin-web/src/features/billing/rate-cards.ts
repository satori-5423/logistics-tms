import type { RateCard, RateCardStatus } from "@logistics/contracts";

export type RateCardAction = "submit" | "approve" | "activate" | "newVersion";

export function rateCardActions(status: RateCardStatus): RateCardAction[] {
  switch (status) {
    case "DRAFT":
      return ["submit"];
    case "PENDING_APPROVAL":
      return ["approve"];
    case "APPROVED":
      return ["activate"];
    case "ACTIVE":
      return ["newVersion"];
    default:
      return [];
  }
}

export interface RateCardDraft {
  name: string;
  customerId: string;
  effectiveFrom: string;
  effectiveTo: string;
}

export type RateCardDraftError = "nameRequired" | "rangeInvalid";

export function validateRateCardDraft(draft: RateCardDraft): RateCardDraftError | null {
  if (!draft.name.trim()) return "nameRequired";
  if (draft.effectiveFrom && draft.effectiveTo && draft.effectiveFrom > draft.effectiveTo) {
    return "rangeInvalid";
  }
  return null;
}

export function currencyMinorDigits(currency: string): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/** Converts a decimal money input to the API's minor units. */
export function toMinorUnits(value: string, currency: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 10 ** currencyMinorDigits(currency));
}

export function rateCardPeriod(card: RateCard): string {
  if (!card.effectiveFrom && !card.effectiveTo) return "-";
  return `${card.effectiveFrom ?? "-"} - ${card.effectiveTo ?? "-"}`;
}
