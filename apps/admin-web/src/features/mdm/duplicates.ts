import type { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@logistics/api-client";
import type { DuplicateCustomerGroup } from "@logistics/api-client";

export const CUSTOMERS_QUERY_KEY = ["customers"] as const;
export const DUPLICATES_QUERY_KEY = ["customer-duplicates"] as const;

/** Stable React/list key; match keys can repeat across match types. */
export function duplicateGroupId(
  group: Pick<DuplicateCustomerGroup, "matchType" | "key">,
): string {
  return `${group.matchType}:${group.key}`;
}

export interface MergeSelection {
  sourceId: string;
  targetId: string;
}

/** Defaults to the first customer as source and the second as target. */
export function defaultMergeSelection(
  group: Pick<DuplicateCustomerGroup, "customers">,
): MergeSelection | null {
  const [source, target] = group.customers;
  return source && target ? { sourceId: source.id, targetId: target.id } : null;
}

export type SelectionSlot = "source" | "target";

/**
 * Applies a select change; picking the customer already used by the other slot
 * swaps the two roles so source and target never collide.
 */
export function updateMergeSelection(
  current: MergeSelection,
  slot: SelectionSlot,
  customerId: string,
): MergeSelection {
  if (slot === "source") {
    if (customerId === current.targetId) {
      return { sourceId: customerId, targetId: current.sourceId };
    }
    return { ...current, sourceId: customerId };
  }
  if (customerId === current.sourceId) {
    return { sourceId: current.targetId, targetId: customerId };
  }
  return { ...current, targetId: customerId };
}

export interface MergePayload {
  sourceCustomerId: string;
  targetCustomerId: string;
}

export function mergePayload(selection: MergeSelection | null | undefined): MergePayload | null {
  if (!selection || selection.sourceId === "" || selection.targetId === "") return null;
  if (selection.sourceId === selection.targetId) return null;
  return {
    sourceCustomerId: selection.sourceId,
    targetCustomerId: selection.targetId,
  };
}

/** Extracts `details.references` from a 409 conflict, if the API sent any. */
export function mergeReferences(error: unknown): string[] {
  if (!(error instanceof ApiError) || error.status !== 409) return [];
  const details = error.details;
  if (!details || typeof details !== "object") return [];
  const references = (details as { references?: unknown }).references;
  if (!Array.isArray(references)) return [];
  return references.filter((reference): reference is string => typeof reference === "string");
}

/** Refreshes both the customer list and the duplicate groups after a merge. */
export async function refreshAfterCustomerMerge(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: CUSTOMERS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: DUPLICATES_QUERY_KEY }),
  ]);
}

export interface MergeGuard {
  tryStart(): boolean;
  finish(): void;
  isActive(): boolean;
}

/** Blocks synchronous double clicks from sending a second merge request. */
export function createMergeGuard(): MergeGuard {
  let active = false;
  return {
    tryStart() {
      if (active) return false;
      active = true;
      return true;
    },
    finish() {
      active = false;
    },
    isActive() {
      return active;
    },
  };
}
