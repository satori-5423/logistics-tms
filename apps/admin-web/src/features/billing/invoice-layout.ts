/** Actions stay in the first visible column so narrow tables can still open details. */
export const INVOICE_COLUMN_ORDER = [
  "actions",
  "invoiceNo",
  "customerId",
  "period",
  "totalAmount",
  "issuedAt",
] as const;

export type InvoiceColumnField = (typeof INVOICE_COLUMN_ORDER)[number];
