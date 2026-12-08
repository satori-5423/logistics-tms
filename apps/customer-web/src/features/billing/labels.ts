import type { Invoice, Statement } from "@logistics/contracts";
import { formatDate } from "@logistics/i18n";

/** Human readable period for statements and invoices. */
export function periodLabel(start: string, end: string, locale: string): string {
  return `${formatDate(start, { locale })} - ${formatDate(end, { locale })}`;
}

export function invoiceFileName(invoice: Pick<Invoice, "invoiceNo">): string {
  return `invoice-${invoice.invoiceNo}.csv`;
}

export function statementFileName(
  statement: Pick<Statement, "periodStart" | "periodEnd">,
): string {
  return `statement-${statement.periodStart}-${statement.periodEnd}.csv`;
}
