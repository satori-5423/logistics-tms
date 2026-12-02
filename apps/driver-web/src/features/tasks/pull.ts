export const PULL_THRESHOLD = 70;

/** Only trigger a refresh from the top of the page after a long downward pull. */
export function shouldRefresh(scrollY: number, startY: number, currentY: number): boolean {
  return scrollY <= 0 && currentY - startY > PULL_THRESHOLD;
}
