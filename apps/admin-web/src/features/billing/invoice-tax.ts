import type { InvoiceDetail, Money } from "@logistics/contracts";

/** Tax is optional in the invoice DTO; show a zero amount of the invoice currency. */
export function invoiceTaxAmount(
  invoice: Pick<InvoiceDetail, "taxAmount" | "totalAmount">,
): Money {
  return invoice.taxAmount ?? { amount: 0, currency: invoice.totalAmount.currency };
}
