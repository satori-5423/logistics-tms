export interface InboxNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

/** Newest first, matching the inbox requirement regardless of API order. */
export function sortByCreatedAtDesc<T extends { createdAt: string }>(items: readonly T[]): T[] {
  return [...items].sort(
    (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
  );
}

export function unreadCount(items: readonly Pick<InboxNotification, "readAt">[]): number {
  return items.filter((item) => item.readAt === null).length;
}
