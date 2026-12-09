export interface AuditExportItem {
  id: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  data: unknown;
  createdAt: string;
}

/** Hard upper bound for one audit export request. */
export const AUDIT_EXPORT_MAX_ROWS = 5_000;

const CSV_HEADERS = ["id", "createdAt", "actorUserId", "action", "entity", "entityId", "data"];

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (text === "") return "";

  // Spreadsheet formula injection guard: a cell beginning with one of these
  // characters is prefixed with an apostrophe before CSV quoting.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function auditCsv(items: AuditExportItem[]): string {
  const rows = [CSV_HEADERS.join(",")];
  for (const item of items) {
    rows.push(
      [
        item.id,
        item.createdAt,
        item.actorUserId ?? "",
        item.action,
        item.entity,
        item.entityId ?? "",
        item.data === null || item.data === undefined ? "" : JSON.stringify(item.data),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${rows.join("\r\n")}\r\n`;
}
