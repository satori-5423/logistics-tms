export interface NotificationPreference {
  type: string;
  in_app: boolean;
  email: boolean;
}

export interface NotificationDraft {
  in_app: boolean;
  email: boolean;
}

/** Editable drafts keyed by notification type. */
export function preferencesToDrafts(
  items: readonly NotificationPreference[],
): Record<string, NotificationDraft> {
  return Object.fromEntries(items.map((item) => [item.type, { in_app: item.in_app, email: item.email }]));
}

export function isPreferenceDirty(
  item: NotificationPreference,
  draft: NotificationDraft | undefined,
): boolean {
  if (!draft) return false;
  return draft.in_app !== item.in_app || draft.email !== item.email;
}
