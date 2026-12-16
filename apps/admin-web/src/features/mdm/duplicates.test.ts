import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { DuplicateCustomerGroup } from "@logistics/api-client";
import {
  CUSTOMERS_QUERY_KEY,
  createMergeGuard,
  defaultMergeSelection,
  duplicateGroupId,
  DUPLICATES_QUERY_KEY,
  mergePayload,
  mergeReferences,
  refreshAfterCustomerMerge,
  updateMergeSelection,
} from "./duplicates.ts";

const group: DuplicateCustomerGroup = {
  key: "acme@example.com",
  matchType: "email",
  customers: [
    { id: "c1", code: "CUS-1", name: "Acme One", email: "acme@example.com", phone: null },
    { id: "c2", code: "CUS-2", name: "Acme Two", email: "acme@example.com", phone: "123" },
    { id: "c3", code: "CUS-3", name: "Acme Three", email: "acme@example.com", phone: null },
  ],
};

describe("duplicate group helpers", () => {
  it("builds a composite group id", () => {
    expect(duplicateGroupId(group)).toBe("email:acme@example.com");
  });

  it("defaults to the first customer as source and the second as target", () => {
    expect(defaultMergeSelection(group)).toEqual({ sourceId: "c1", targetId: "c2" });
    expect(defaultMergeSelection({ customers: group.customers.slice(0, 1) })).toBeNull();
  });

  it("updates selections and swaps when the other side is picked", () => {
    const current = { sourceId: "c1", targetId: "c2" };
    expect(updateMergeSelection(current, "source", "c3")).toEqual({
      sourceId: "c3",
      targetId: "c2",
    });
    expect(updateMergeSelection(current, "target", "c3")).toEqual({
      sourceId: "c1",
      targetId: "c3",
    });
    expect(updateMergeSelection(current, "source", "c2")).toEqual({
      sourceId: "c2",
      targetId: "c1",
    });
    expect(updateMergeSelection(current, "target", "c1")).toEqual({
      sourceId: "c2",
      targetId: "c1",
    });
  });

  it("builds a merge payload only for two distinct customers", () => {
    expect(mergePayload({ sourceId: "c1", targetId: "c2" })).toEqual({
      sourceCustomerId: "c1",
      targetCustomerId: "c2",
    });
    expect(mergePayload({ sourceId: "c1", targetId: "c1" })).toBeNull();
    expect(mergePayload(null)).toBeNull();
    expect(mergePayload({ sourceId: "", targetId: "c2" })).toBeNull();
  });
});

describe("merge conflict references", () => {
  it("extracts reference names from a 409 conflict", () => {
    const error = new ApiError(409, {
      error: {
        code: "CONFLICT",
        message: "customer has references and cannot be merged",
        details: { references: ["orders", "address"] },
      },
    });
    expect(mergeReferences(error)).toEqual(["orders", "address"]);
  });

  it("ignores other statuses, malformed details and non-API errors", () => {
    expect(mergeReferences(new Error("boom"))).toEqual([]);
    expect(
      mergeReferences(new ApiError(422, { error: { code: "UNPROCESSABLE", message: "unavailable" } })),
    ).toEqual([]);
    const missingDetails = new ApiError(409, {
      error: { code: "CONFLICT", message: "conflict", details: { references: "orders" } },
    });
    expect(mergeReferences(missingDetails)).toEqual([]);
    const mixed = new ApiError(409, {
      error: { code: "CONFLICT", message: "conflict", details: { references: ["orders", 1, null] } },
    });
    expect(mergeReferences(mixed)).toEqual(["orders"]);
  });
});

describe("refreshAfterCustomerMerge", () => {
  it("invalidates both the customers and duplicates queries", async () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await refreshAfterCustomerMerge(queryClient);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: CUSTOMERS_QUERY_KEY });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: DUPLICATES_QUERY_KEY });
  });
});

describe("createMergeGuard", () => {
  it("blocks a duplicate request until the first settles", () => {
    const guard = createMergeGuard();
    expect(guard.isActive()).toBe(false);
    expect(guard.tryStart()).toBe(true);
    expect(guard.isActive()).toBe(true);
    expect(guard.tryStart()).toBe(false);
    guard.finish();
    expect(guard.isActive()).toBe(false);
    expect(guard.tryStart()).toBe(true);
  });
});
