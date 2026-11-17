import type { InvoiceDetail } from "@logistics/contracts";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { currencyFractionDigits } from "./statement-csv.ts";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const LINE_HEIGHT = 14;

/**
 * Standard Helvetica only covers Latin-1/WinAnsi. Replace characters outside
 * that range (including CJK) with "?" so rendering never fails.
 */
export function latin1Text(value: string): string {
  return value.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function money(amount: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency.toUpperCase()}`;
}

function fit(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const safe = latin1Text(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let result = safe;
  while (result.length > 0 && font.widthOfTextAtSize(`${result}...`, size) > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}...`;
}

interface PdfContext {
  page: PDFPage;
  y: number;
}

/**
 * Render an issued invoice as an A4 PDF with header metadata, statement lines
 * and total. Long line lists paginate; every page repeats the table header.
 */
export async function invoicePdf(
  invoice: InvoiceDetail,
  customerName: string,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.setTitle(latin1Text(`Invoice ${invoice.invoiceNo}`));
  document.setAuthor("Logistics TMS");
  document.setSubject(latin1Text(`Statement ${invoice.statementNo}`));

  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);

  let context: PdfContext = {
    page: document.addPage(A4),
    y: A4[1] - MARGIN,
  };
  const pageWidth = A4[0];
  const left = MARGIN;
  const right = pageWidth - MARGIN;
  const amountWidth = 110;
  const descriptionWidth = right - left - 120 - amountWidth - 20;

  const draw = (
    text: string,
    x: number,
    y: number,
    size: number,
    typeface: PDFFont = font,
    color = rgb(0.1, 0.1, 0.1),
  ): void => {
    context.page.drawText(latin1Text(text), { x, y, size, font: typeface, color });
  };

  const startPage = (): void => {
    context = { page: document.addPage(A4), y: A4[1] - MARGIN };
  };

  const tableHeader = (): void => {
    context.y -= LINE_HEIGHT;
    draw("Waybill", left, context.y, 9, bold);
    draw("Description", left + 120, context.y, 9, bold);
    const label = "Amount";
    draw(label, right - font.widthOfTextAtSize(label, 9), context.y, 9, bold);
    context.y -= 4;
    context.page.drawLine({
      start: { x: left, y: context.y },
      end: { x: right, y: context.y },
      thickness: 0.5,
      color: rgb(0.55, 0.55, 0.55),
    });
    context.y -= 10;
  };

  const ensureSpace = (needed: number): void => {
    if (context.y - needed >= MARGIN + 30) return;
    startPage();
    tableHeader();
  };

  draw("INVOICE", left, context.y - 20, 22, bold);
  context.y -= 46;

  const fields: Array<[string, string]> = [
    ["Invoice No", invoice.invoiceNo],
    ["Statement No", invoice.statementNo],
    ["Customer", customerName || invoice.customerId],
    ["Period", `${invoice.periodStart} to ${invoice.periodEnd}`],
    ["Status", invoice.status],
    ["Issued At", invoice.issuedAt.replace("T", " ").slice(0, 19) + " UTC"],
    [
      "Tax",
      money(
        invoice.taxAmount?.amount ?? 0,
        invoice.taxAmount?.currency ?? invoice.totalAmount.currency,
      ),
    ],
    ["Tax Rate", invoice.taxRateName ?? "-"],
  ];
  for (const [label, value] of fields) {
    draw(label, left, context.y, 10, bold);
    draw(fit(value, font, 10, right - left - 120), left + 120, context.y, 10);
    context.y -= 16;
  }

  context.y -= 8;
  tableHeader();

  if (invoice.lines.length === 0) {
    draw("No line items", left, context.y, 10);
    context.y -= LINE_HEIGHT;
  }

  for (const line of invoice.lines) {
    ensureSpace(LINE_HEIGHT + 8);
    draw(fit(line.waybillNo ?? "-", font, 9, 110), left, context.y, 9);
    draw(fit(line.description, font, 9, descriptionWidth), left + 120, context.y, 9);
    const amount = money(line.amount.amount, line.amount.currency);
    draw(amount, right - font.widthOfTextAtSize(amount, 9), context.y, 9);
    context.y -= LINE_HEIGHT;
  }

  ensureSpace(50);
  context.y -= 6;
  context.page.drawLine({
    start: { x: left, y: context.y },
    end: { x: right, y: context.y },
    thickness: 0.5,
    color: rgb(0.55, 0.55, 0.55),
  });
  context.y -= 20;
  draw("Total", left, context.y, 11, bold);
  const total = money(invoice.totalAmount.amount, invoice.totalAmount.currency);
  draw(total, right - bold.widthOfTextAtSize(total, 11), context.y, 11, bold);

  const pages = document.getPages();
  pages.forEach((page, index) => {
    const label = `Page ${index + 1} of ${pages.length}`;
    page.drawText(label, {
      x: page.getWidth() - MARGIN - font.widthOfTextAtSize(label, 8),
      y: 28,
      size: 8,
      font,
      color: rgb(0.45, 0.45, 0.45),
    });
  });

  return document.save();
}
