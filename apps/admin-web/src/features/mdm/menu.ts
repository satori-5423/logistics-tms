/**
 * Focus index inside a menu when Tab or Shift+Tab is pressed. The menu keeps
 * focus instead of letting it escape, so Tab+Enter can pick an item.
 */
export function nextMenuIndex(current: number, count: number, backwards: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return backwards ? count - 1 : 0;
  return (current + (backwards ? -1 : 1) + count) % count;
}

/**
 * Returns the index that Tab should move focus to, or null when the key is not
 * Tab or the menu has no enabled items.
 */
export function menuTabTarget(
  key: string,
  shiftKey: boolean,
  currentIndex: number,
  count: number,
): number | null {
  if (key !== "Tab" || count <= 0) return null;
  return nextMenuIndex(currentIndex, count, shiftKey);
}
