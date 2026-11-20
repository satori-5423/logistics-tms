import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const A4_LANDSCAPE: [number, number] = [841.89, 595.28];
const MARGIN = 36;
const TITLE_HEIGHT = 34;
const HEADER_HEIGHT = 20;
const ROW_HEIGHT = 14;

/** Standard Helvetica only covers Latin-1; replace anything else with "?". */
export function latin1Text(value: string): string {
  return value.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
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

export interface ReportPdfColumn {
  header: string;
  width: number;
  align?: "left" | "right";
}

export interface ReportPdfInput {
  title: string;
  subtitle: string;
  columns: readonly ReportPdfColumn[];
  rows: readonly (readonly string[])[];
}

interface Cursor {
  page: PDFPage;
  y: number;
}

/**
 * Render a landscape A4 table report. Rows paginate with the table header
 * repeated on every page; long cell text is truncated with an ellipsis.
 */
export async function reportPdf(input: ReportPdfInput): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.setTitle(latin1Text(input.title));
  document.setAuthor("Logistics TMS");
  document.setSubject(latin1Text(input.subtitle));

  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const left = MARGIN;
  const tableWidth = input.columns.reduce((sum, column) => sum + column.width, 0);
  const maxTableWidth = A4_LANDSCAPE[0] - 2 * MARGIN;
  if (tableWidth > maxTableWidth) {
    throw new Error(`report table is too wide: ${tableWidth} > ${maxTableWidth}`);
  }

  const cursor: Cursor = { page: document.addPage(A4_LANDSCAPE), y: 0 };
  const startPage = (): void => {
    cursor.y = A4_LANDSCAPE[1] - MARGIN;
    cursor.page.drawText(fit(input.title, bold, 16, maxTableWidth), {
      x: left,
      y: cursor.y,
      size: 16,
      font: bold,
    });
    cursor.y -= 20;
    cursor.page.drawText(fit(input.subtitle, font, 10, maxTableWidth), {
      x: left,
      y: cursor.y,
      size: 10,
      font,
      color: rgb(0.35, 0.35, 0.35),
    });
    cursor.y -= TITLE_HEIGHT - 20;
    drawHeader();
  };
  const drawHeader = (): void => {
    let x = left;
    cursor.page.drawRectangle({
      x: left,
      y: cursor.y - HEADER_HEIGHT + 4,
      width: tableWidth,
      height: HEADER_HEIGHT,
      color: rgb(0.93, 0.93, 0.93),
    });
    for (const column of input.columns) {
      cursor.page.drawText(fit(column.header, bold, 9, column.width - 6), {
        x: column.align === "right" ? x + column.width - 3 - bold.widthOfTextAtSize(fit(column.header, bold, 9, column.width - 6), 9) : x + 3,
        y: cursor.y - HEADER_HEIGHT + 10,
        size: 9,
        font: bold,
      });
      x += column.width;
    }
    cursor.y -= HEADER_HEIGHT;
  };

  startPage();

  for (const row of input.rows) {
    if (cursor.y - ROW_HEIGHT < MARGIN) {
      cursor.page = document.addPage(A4_LANDSCAPE);
      cursor.y = A4_LANDSCAPE[1] - MARGIN;
      drawHeader();
    }
    let x = left;
    for (const [index, column] of input.columns.entries()) {
      const text = fit(row[index] ?? "", font, 8, column.width - 6);
      const width = font.widthOfTextAtSize(text, 8);
      cursor.page.drawText(text, {
        x: column.align === "right" ? x + column.width - 3 - width : x + 3,
        y: cursor.y - 11,
        size: 8,
        font,
      });
      x += column.width;
    }
    cursor.y -= ROW_HEIGHT;
    cursor.page.drawLine({
      start: { x: left, y: cursor.y + 2 },
      end: { x: left + tableWidth, y: cursor.y + 2 },
      thickness: 0.3,
      color: rgb(0.88, 0.88, 0.88),
    });
  }

  return document.save();
}
