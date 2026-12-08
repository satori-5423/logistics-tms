import type { InvoiceDetail, Money, StatementDetail } from "@logistics/contracts";

const STATEMENT_HEADER = [
  "statementId",
  "customerId",
  "periodStart",
  "periodEnd",
  "status",
  "totalAmount",
  "statementCurrency",
  "chargeId",
  "orderId",
  "waybillNo",
  "description",
  "chargeAmount",
  "chargeCurrency",
  "chargeCreatedAt",
];

const INVOICE_HEADER = [
  "invoiceId",
  "invoiceNo",
  "statementId",
  "customerId",
  "periodStart",
  "periodEnd",
  "status",
  "totalAmount",
  "currency",
  "chargeId",
  "orderId",
  "waybillNo",
  "description",
  "chargeAmount",
  "chargeCurrency",
  "chargeCreatedAt",
];

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function row(values: unknown[]): string {
  return values.map(cell).join(",");
}

function amount(value: Money): string {
  return (value.amount / 100).toFixed(2);
}

export function statementCsv(statement: StatementDetail): string {
  const lines = statement.lines.map((line) =>
    row([
      statement.id,
      statement.customerId,
      statement.periodStart,
      statement.periodEnd,
      statement.status,
      amount(statement.totalAmount),
      statement.totalAmount.currency,
      line.chargeId,
      line.orderId,
      line.waybillNo,
      line.description,
      amount(line.amount),
      line.amount.currency,
      line.chargeCreatedAt,
    ]),
  );
  if (lines.length === 0) {
    lines.push(
      row([
        statement.id,
        statement.customerId,
        statement.periodStart,
        statement.periodEnd,
        statement.status,
        amount(statement.totalAmount),
        statement.totalAmount.currency,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]),
    );
  }
  return [row(STATEMENT_HEADER), ...lines].join("\r\n") + "\r\n";
}

export function invoiceCsv(invoice: InvoiceDetail): string {
  const lines = invoice.lines.map((line) =>
    row([
      invoice.id,
      invoice.invoiceNo,
      invoice.statementId,
      invoice.customerId,
      invoice.periodStart,
      invoice.periodEnd,
      invoice.status,
      amount(invoice.totalAmount),
      invoice.totalAmount.currency,
      line.chargeId,
      line.orderId,
      line.waybillNo,
      line.description,
      amount(line.amount),
      line.amount.currency,
      line.chargeCreatedAt,
    ]),
  );
  if (lines.length === 0) {
    lines.push(
      row([
        invoice.id,
        invoice.invoiceNo,
        invoice.statementId,
        invoice.customerId,
        invoice.periodStart,
        invoice.periodEnd,
        invoice.status,
        amount(invoice.totalAmount),
        invoice.totalAmount.currency,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]),
    );
  }
  return [row(INVOICE_HEADER), ...lines].join("\r\n") + "\r\n";
}
