/** Parses the putaway quantity; only positive whole numbers are accepted. */
export function parseQuantityInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  return Number(trimmed);
}
