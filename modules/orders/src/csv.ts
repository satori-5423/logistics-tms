/**
 * Minimal RFC 4180 style CSV parser.
 *
 * The order import endpoint accepts a small spreadsheet export, so a dedicated
 * dependency is not justified. The parser supports quoted fields, escaped
 * quotes (""), commas and newlines inside quotes, CRLF and a UTF-8 BOM.
 * It keeps the physical start line of every record so validation errors can
 * point at the row the operator sees in their spreadsheet.
 */

export class CsvParseError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(`${message} (line ${line})`);
    this.name = "CsvParseError";
    this.line = line;
  }
}

export interface CsvRecord {
  /** 1-based physical line where this record starts. */
  line: number;
  values: string[];
}

export interface ParsedCsv {
  header: string[];
  records: CsvRecord[];
}

function isBlankRecord(record: CsvRecord): boolean {
  return record.values.every((value) => value.trim() === "");
}

export function parseCsv(input: string): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];

  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let recordStarted = false;

  const finishRecord = (): void => {
    row.push(field);
    records.push({ line: recordLine, values: row });
    row = [];
    field = "";
    recordStarted = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      recordStarted = true;
      continue;
    }

    if (char === ",") {
      row.push(field);
      field = "";
      recordStarted = true;
      continue;
    }

    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      finishRecord();
      line += 1;
      recordLine = line;
      continue;
    }

    field += char;
    recordStarted = true;
  }

  if (inQuotes) throw new CsvParseError("unterminated quoted field", recordLine);
  if (recordStarted || field.length > 0 || row.length > 0) finishRecord();

  const meaningful = records.filter((record) => !isBlankRecord(record));
  const [headerRecord, ...dataRecords] = meaningful;
  if (!headerRecord) return { header: [], records: [] };

  return { header: headerRecord.values, records: dataRecords };
}
