import type { FreightQuote } from "@logistics/contracts";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { latin1Text } from "./invoice-pdf.ts";
import { currencyFractionDigits } from "./statement-csv.ts";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;

export interface QuotePdfInput {
  quote: FreightQuote;
  customerName: string;
  generatedAt: string;
  validUntil: string;
}

function money(amount: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency.toUpperCase()}`;
}

function timestamp(value: string): string {
  return `${value.replace("T", " ").slice(0, 16)} UTC`;
}

/** Render a non-binding freight quote as a single A4 PDF. */
export async function quotePdf(input: QuotePdfInput): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.setTitle("Freight quote");
  document.setAuthor("Logistics TMS");
  document.setSubject(latin1Text(`Quote for ${input.customerName}`));

  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const page = document.addPage(A4);
  const left = MARGIN;
  const right = page.getWidth() - MARGIN;
  let y = page.getHeight() - MARGIN;

  const draw = (text: string, x: number, yPos: number, size: number, typeface = font) => {
    page.drawText(latin1Text(text), {
      x,
      y: yPos,
      size,
      font: typeface,
      color: rgb(0.1, 0.1, 0.1),
    });
  };

  draw("FREIGHT QUOTE", left, y - 24, 22, bold);
  y -= 58;

  const fields: Array<[string, string]> = [
    ["Customer", input.customerName],
    ["Generated At", timestamp(input.generatedAt)],
    ["Valid Until", input.validUntil],
    ["Amount", money(input.quote.amount.amount, input.quote.amount.currency)],
    ["Basis", input.quote.basis],
    ["Billable Quantity", String(input.quote.billableQuantity)],
    ["Minimum Charge Applied", input.quote.minimumApplied ? "Yes" : "No"],
  ];
  for (const [label, value] of fields) {
    draw(label, left, y, 10, bold);
    draw(value, left + 170, y, 10);
    y -= 22;
  }

  y -= 10;
  page.drawLine({
    start: { x: left, y },
    end: { x: right, y },
    thickness: 0.5,
    color: rgb(0.55, 0.55, 0.55),
  });
  y -= 24;
  draw(
    "This is a non-binding freight estimate based on the current rate and order draft.",
    left,
    y,
    9,
  );
  y -= 14;
  draw("Prices are not locked and may change before the order is placed.", left, y, 9);

  return document.save();
}
