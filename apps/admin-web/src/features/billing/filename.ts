/** CSV filenames follow the business numbers shown to finance staff. */
export function statementCsvFilename(statementNo: string): string {
  return `${statementNo}.csv`;
}

export function invoiceCsvFilename(invoiceNo: string): string {
  return `${invoiceNo}.csv`;
}

export function invoicePdfFilename(invoiceNo: string): string {
  return `${invoiceNo}.pdf`;
}
