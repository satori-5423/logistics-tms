import type { CycleCountStatus } from "@logistics/api-client";

interface CountLike {
  status: CycleCountStatus;
  lineCount: number;
  countedLines: number;
}

/** Lines can only be counted while the count is a draft or in progress. */
export function canEditCount(count: Pick<CountLike, "status">): boolean {
  return count.status === "DRAFT" || count.status === "COUNTING";
}

/**
 * The backend only accepts a submission from COUNTING and rejects it when any
 * line is still uncounted; the button mirrors that rule.
 */
export function canSubmitCount(count: CountLike): boolean {
  return count.status === "COUNTING" && count.lineCount > 0 && count.countedLines >= count.lineCount;
}

export function canApproveCount(count: Pick<CountLike, "status">): boolean {
  return count.status === "REVIEW";
}

/** Completed counts are final; cancelled ones are already terminal. */
export function canCancelCount(count: Pick<CountLike, "status">): boolean {
  return count.status !== "COMPLETED" && count.status !== "CANCELLED";
}

export function differenceLabel(expected: number, counted: number): string {
  const difference = counted - expected;
  return difference > 0 ? `+${difference}` : String(difference);
}
