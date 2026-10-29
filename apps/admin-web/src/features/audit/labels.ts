import type { AuditLogEntry } from "@logistics/api-client";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** i18n keys cannot contain dots, so action codes are flattened. */
export function actionLabelKey(action: string): string {
  return action.replaceAll(".", "_");
}

export function entityLabelKey(entity: string): string {
  return entity.replaceAll(".", "_");
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Unknown UUIDs stay readable without taking up a full column. */
export function shortId(value: string, length = 8): string {
  return value.slice(0, length);
}

/** Non-UUID entity ids (for example a waybill number) are already business ids. */
export function fallbackEntityId(entityId: string): string {
  return isUuid(entityId) ? shortId(entityId) : entityId;
}

export function uniqueEntityIds(entries: readonly AuditLogEntry[], entity: string): string[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.entity !== entity || !entry.entityId) continue;
    seen.add(entry.entityId);
  }
  return [...seen];
}

/** System events have no actor; known users resolve to usernames. */
export function actorLabel(
  actorUserId: string | null,
  userNames: ReadonlyMap<string, string>,
  systemLabel: string,
  length = 8,
): string {
  if (!actorUserId) return systemLabel;
  return userNames.get(actorUserId) ?? shortId(actorUserId, length);
}
