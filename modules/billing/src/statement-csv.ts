import type { InvoiceDetail, Money, StatementDetail } from "@logistics/contracts";
import en from "../i18n/en.json";
import ja from "../i18n/ja.json";
import zhCN from "../i18n/zh-CN.json";

type CsvLanguage = "en" | "zh-CN" | "ja";

interface CsvCatalog {
  columns: Record<string, string>;
  status: Record<string, string>;
}

const CATALOGS: Record<CsvLanguage, CsvCatalog> = {
  en: en as CsvCatalog,
  "zh-CN": zhCN as CsvCatalog,
  ja: ja as CsvCatalog,
};

export interface CsvOptions {
  language?: CsvLanguage | string;
  customerName?: string | null;
  statementNo?: string | null;
}

const STATEMENT_COLUMNS = [
  "statementNo",
  "customer",
  "periodStart",
  "periodEnd",
  "status",
  "total",
  "currency",
  "waybill",
  "description",
  "chargeAmount",
  "chargeCurrency",
  "chargeDate",
] as const;

const INVOICE_COLUMNS = [
  "invoiceNo",
  "statementNo",
  "customer",
  "periodStart",
  "periodEnd",
  "status",
  "total",
  "currency",
  "taxAmount",
  "taxRateName",
  "waybill",
  "description",
  "chargeAmount",
  "chargeCurrency",
  "chargeDate",
] as const;

/** Pick the first supported language from an Accept-Language header. */
export function csvLanguage(acceptLanguage: string | undefined): CsvLanguage {
  const first = acceptLanguage?.split(",")[0]?.trim().toLowerCase() ?? "";
  if (first.startsWith("zh")) return "zh-CN";
  if (first.startsWith("ja")) return "ja";
  return "en";
}

function catalog(language: string | undefined): CsvCatalog {
  return CATALOGS[(language as CsvLanguage) ?? "en"] ?? CATALOGS.en;
}

const FRACTION_DIGITS = new Map<string, number>();

/**
 * ISO 4217 minor-unit digits, resolved the same way as `formatMoney`
 * (`Intl.NumberFormat` currency metadata). Results are cached; unknown codes
 * fall back to 2 digits.
 */
export function currencyFractionDigits(currency: string): number {
  const code = currency.toUpperCase();
  const cached = FRACTION_DIGITS.get(code);
  if (cached !== undefined) return cached;

  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  FRACTION_DIGITS.set(code, digits);
  return digits;
}

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function row(values: unknown[]): string {
  return values.map(cell).join(",");
}

function amount(value: Money): string {
  const digits = currencyFractionDigits(value.currency);
  return (value.amount / 10 ** digits).toFixed(digits);
}

function header(catalogValue: CsvCatalog, columns: readonly string[]): string {
  return row(columns.map((column) => catalogValue.columns[column] ?? column));
}

function statusLabel(catalogValue: CsvCatalog, status: string): string {
  return catalogValue.status[status] ?? status;
}

export function statementCsv(statement: StatementDetail, options: CsvOptions = {}): string {
  const catalogValue = catalog(options.language);
  const customer = options.customerName ?? "";
  const statementNo = options.statementNo ?? "";
  const lines = statement.lines.map((line) =>
    row([
      statementNo,
      customer,
      statement.periodStart,
      statement.periodEnd,
      statusLabel(catalogValue, statement.status),
      amount(statement.totalAmount),
      statement.totalAmount.currency,
      line.waybillNo,
      line.description,
      amount(line.amount),
      line.amount.currency,
      line.chargeCreatedAt.slice(0, 10),
    ]),
  );
  if (lines.length === 0) {
    lines.push(
      row([
        statementNo,
        customer,
        statement.periodStart,
        statement.periodEnd,
        statusLabel(catalogValue, statement.status),
        amount(statement.totalAmount),
        statement.totalAmount.currency,
        "",
        "",
        "",
        "",
        "",
      ]),
    );
  }
  return [header(catalogValue, STATEMENT_COLUMNS), ...lines].join("\r\n") + "\r\n";
}

export function invoiceCsv(invoice: InvoiceDetail, options: CsvOptions = {}): string {
  const catalogValue = catalog(options.language);
  const customer = options.customerName ?? "";
  const statementNo = options.statementNo ?? "";
  const tax = invoice.taxAmount ?? { amount: 0, currency: invoice.totalAmount.currency };
  const taxRateName = invoice.taxRateName ?? "";
  const lines = invoice.lines.map((line) =>
    row([
      invoice.invoiceNo,
      statementNo,
      customer,
      invoice.periodStart,
      invoice.periodEnd,
      statusLabel(catalogValue, invoice.status),
      amount(invoice.totalAmount),
      invoice.totalAmount.currency,
      amount(tax),
      taxRateName,
      line.waybillNo,
      line.description,
      amount(line.amount),
      line.amount.currency,
      line.chargeCreatedAt.slice(0, 10),
    ]),
  );
  if (lines.length === 0) {
    lines.push(
      row([
        invoice.invoiceNo,
        statementNo,
        customer,
        invoice.periodStart,
        invoice.periodEnd,
        statusLabel(catalogValue, invoice.status),
        amount(invoice.totalAmount),
        invoice.totalAmount.currency,
        amount(tax),
        taxRateName,
        "",
        "",
        "",
        "",
        "",
      ]),
    );
  }
  return [header(catalogValue, INVOICE_COLUMNS), ...lines].join("\r\n") + "\r\n";
}
