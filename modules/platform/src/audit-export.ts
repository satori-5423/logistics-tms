import { csvCell } from "./utils.ts";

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
