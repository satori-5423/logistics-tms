import type { CarrierSettlementStatus } from "@logistics/api-client";

export type SettlementAction = "approve" | "pay" | "dispute";

export function settlementActions(status: CarrierSettlementStatus): SettlementAction[] {
  switch (status) {
    case "PENDING":
      return ["approve", "dispute"];
    case "APPROVED":
      return ["pay", "dispute"];
    case "DISPUTED":
      return ["approve"];
    case "PAID":
      return [];
    default:
      return [];
  }
}

export function normalizePaymentReference(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

export function isValidSettlementRange(from: string, to: string): boolean {
  return !from || !to || from <= to;
}
