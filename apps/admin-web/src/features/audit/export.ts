import type { AuditLogEntry } from "@logistics/api-client";
import { prettyJson } from "./audit.ts";

export interface AuditExportRow {
  time: string;
  action: string;
  entity: string;
  entityId: string;
  actor: string;
  data: unknown;
}

export interface AuditExportLabels {
  time: (value: string) => string;
  action: (value: string) => string;
  entity: (value: string) => string;
  entityId: (entry: AuditLogEntry) => string;
  actor: (entry: AuditLogEntry) => string;
}

export function buildAuditExportRows(
  entries: readonly AuditLogEntry[],
  labels: AuditExportLabels,
): AuditExportRow[] {
  return entries.map((entry) => ({
    time: labels.time(entry.createdAt),
    action: labels.action(entry.action),
    entity: labels.entity(entry.entity),
    entityId: labels.entityId(entry),
    actor: labels.actor(entry),
    data: entry.data,
  }));
}

const FORMULA_PREFIX = /^[=+\-@]/;

export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function auditCsv(rows: readonly AuditExportRow[], headers: readonly string[]): string {
  const lines = rows.map((row) =>
    [
      row.time,
      row.action,
      row.entity,
      row.entityId,
      row.actor,
      prettyJson(row.data),
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [headers.map(escapeCsvCell).join(","), ...lines].join("\r\n") + "\r\n";
}

export function auditJson(rows: readonly AuditExportRow[]): string {
  return JSON.stringify(rows, null, 2);
}

/** Loads audit pages until max entries or a short page is reached. */
export async function fetchAllAuditLogs(
  loadPage: (query: { limit: number; offset: number }) => Promise<{ items: AuditLogEntry[] }>,
  max = 5000,
  pageSize = 200,
): Promise<AuditLogEntry[]> {
  const entries: AuditLogEntry[] = [];
  for (let offset = 0; offset < max; offset += pageSize) {
    const limit = Math.min(pageSize, max - offset);
    const page = await loadPage({ limit, offset });
    entries.push(...page.items);
    if (page.items.length < limit) break;
  }
  return entries.slice(0, max);
}

/** Loads every customer page for export name/code mapping. */
export async function fetchAllCustomers(
  loadPage: (query: { page: number; pageSize: number }) => Promise<{
    items: Array<{ id: string; code: string }>;
    total: number;
  }>,
  pageSize = 200,
): Promise<Array<{ id: string; code: string }>> {
  const customers: Array<{ id: string; code: string }> = [];
  for (let page = 1; ; page += 1) {
    const result = await loadPage({ page, pageSize });
    customers.push(...result.items);
    if (result.items.length === 0 || customers.length >= result.total) break;
  }
  return customers;
}
