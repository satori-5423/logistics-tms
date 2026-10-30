export interface AuditFilters {
  action: string;
  entity: string;
  entityId: string;
  actorUserId: string;
}

export interface AuditQuery {
  action?: string;
  entity?: string;
  entityId?: string;
  actorUserId?: string;
  limit: number;
  offset: number;
}

export type AuditFilterError = "actorInvalid";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function emptyAuditFilters(): AuditFilters {
  return { action: "", entity: "", entityId: "", actorUserId: "" };
}

export function normalizeAuditFilters(filters: AuditFilters): AuditFilters {
  return {
    action: filters.action.trim(),
    entity: filters.entity.trim(),
    entityId: filters.entityId.trim(),
    actorUserId: filters.actorUserId.trim(),
  };
}

export function validateAuditFilters(filters: AuditFilters): AuditFilterError | null {
  const actorUserId = filters.actorUserId.trim();
  if (actorUserId && !UUID_PATTERN.test(actorUserId)) return "actorInvalid";
  return null;
}

/** Builds the API query and leaves blank filters out. */
export function buildAuditQuery(filters: AuditFilters, limit: number, offset: number): AuditQuery {
  const normalized = normalizeAuditFilters(filters);
  const query: AuditQuery = { limit, offset };
  if (normalized.action) query.action = normalized.action;
  if (normalized.entity) query.entity = normalized.entity;
  if (normalized.entityId) query.entityId = normalized.entityId;
  if (normalized.actorUserId) query.actorUserId = normalized.actorUserId;
  return query;
}

/** The API has no total count, so a full page implies that another may exist. */
export function hasNextAuditPage(itemCount: number, limit: number): boolean {
  return itemCount >= limit;
}

export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null, null, 2) ?? "null";
  } catch {
    return String(value);
  }
}

export function formatAuditTime(value: string, locale: string): string {
  return new Date(value).toLocaleString(locale);
}

/** Export filenames use the Asia/Shanghai calendar date and an ASCII suffix. */
export function auditExportFilename(extension: "csv" | "json", now: Date = new Date()): string {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return `audit-${date}.${extension}`;
}
