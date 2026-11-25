import { describe, expect, it } from "vitest";
import type { Order } from "@logistics/contracts";
import { ApiError } from "@logistics/api-client";
import {
  canApproveOrder,
  canEditPriority,
  canRejectOrder,
  clampPage,
  errorCodeOf,
  errorMessageOf,
  hasActiveFilters,
  isEligible,
  isForbidden,
  isPriorityChange,
  isRejectReasonValid,
  MAX_ORDER_PRIORITY,
  MAX_REJECT_REASON,
  parsePriorityInput,
  summarizeAllocation,
  toRejectInput,
  validateSplit,
  MAX_SEARCH_LENGTH,
  normalizeSearchTerm,
  ORDER_STATUSES,
  pageCount,
  partitionForBatch,
  summarizeBatch,
  toOrdersListQuery,
} from "./lib.ts";

function order(id: string, status: Order["status"]): Order {
  return {
    id,
    reference: `SO-${id}`,
    customerId: "00000000-0000-4000-8000-000000000001",
    customerName: "Customer",
    warehouseId: "00000000-0000-4000-8000-000000000002",
    warehouseName: "Warehouse",
    status,
    requestedDate: null,
    remark: null,
    lineCount: 1,
    waybillNo: null,
    lines: [],
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  };
}

describe("order batch eligibility", () => {
  it("lists every order status exactly once", () => {
    expect([...ORDER_STATUSES].sort()).toEqual(
      ["ALLOCATED", "CANCELLED", "CREATED", "DELIVERED", "DRAFT", "PENDING_APPROVAL", "SHIPPED"],
    );
  });

  it("only allocates CREATED orders", () => {
    expect(isEligible(order("1", "CREATED"), "allocate")).toBe(true);
    for (const status of ["ALLOCATED", "SHIPPED", "DELIVERED", "CANCELLED"] as const) {
      expect(isEligible(order("1", status), "allocate")).toBe(false);
    }
  });

  it("cancels CREATED and ALLOCATED orders", () => {
    expect(isEligible(order("1", "CREATED"), "cancel")).toBe(true);
    expect(isEligible(order("1", "ALLOCATED"), "cancel")).toBe(true);
    for (const status of ["SHIPPED", "DELIVERED", "CANCELLED"] as const) {
      expect(isEligible(order("1", status), "cancel")).toBe(false);
    }
  });

  it("splits a selection into eligible and skipped orders", () => {
    const orders = [
      order("1", "CREATED"),
      order("2", "ALLOCATED"),
      order("3", "SHIPPED"),
      order("4", "CANCELLED"),
    ];
    const partition = partitionForBatch(orders, "allocate");
    expect(partition.eligible.map((entry) => entry.id)).toEqual(["1"]);
    expect(partition.skipped.map((entry) => entry.id)).toEqual(["2", "3", "4"]);
  });
});

describe("summarizeBatch", () => {
  it("counts successes and failures", () => {
    const summary = summarizeBatch([
      { id: "1", reference: "SO-1", ok: true },
      { id: "2", reference: "SO-2", ok: false, code: "CONFLICT", message: "cannot cancel order in status SHIPPED" },
      { id: "3", reference: "SO-3", ok: true },
    ]);
    expect(summary.total).toBe(3);
    expect(summary.succeeded).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.failures).toHaveLength(1);
    expect(summary.failures[0]).toMatchObject({ id: "2", code: "CONFLICT" });
  });

  it("returns an empty summary for an empty batch", () => {
    expect(summarizeBatch([])).toEqual({ total: 0, succeeded: 0, failed: 0, failures: [] });
  });
});

describe("error helpers", () => {
  it("reads the code of an ApiError", () => {
    const error = new ApiError(409, { error: { code: "CONFLICT", message: "order was modified" } });
    expect(errorCodeOf(error)).toBe("CONFLICT");
    expect(errorMessageOf(error)).toBe("order was modified");
  });

  it("falls back for non-API errors", () => {
    expect(errorCodeOf(new Error("boom"))).toBeUndefined();
    expect(errorCodeOf("boom")).toBeUndefined();
    expect(errorMessageOf("boom")).toBe("boom");
  });

  it("flags permission failures", () => {
    const forbidden = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission: transport:read" } });
    expect(isForbidden(forbidden)).toBe(true);
    expect(isForbidden(new ApiError(409, { error: { code: "CONFLICT", message: "conflict" } }))).toBe(false);
    expect(isForbidden(new Error("boom"))).toBe(false);
  });
});

describe("pagination helpers", () => {
  it("computes the page count", () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(20, 20)).toBe(1);
    expect(pageCount(21, 20)).toBe(2);
    expect(pageCount(21, 0)).toBe(1);
  });

  it("clamps the requested page", () => {
    expect(clampPage(0, 41, 20)).toBe(1);
    expect(clampPage(2, 41, 20)).toBe(2);
    expect(clampPage(5, 41, 20)).toBe(3);
  });
});

describe("order list filters", () => {
  const empty = { status: "", customerId: "", q: "" } as const;

  it("omits empty filters", () => {
    expect(toOrdersListQuery(empty, 1, 20)).toEqual({ page: 1, pageSize: 20 });
  });

  it("passes status, customer and reference search", () => {
    expect(
      toOrdersListQuery(
        { status: "CREATED", customerId: "00000000-0000-4000-8000-000000000001", q: "SO-2026" },
        2,
        50,
      ),
    ).toEqual({
      status: "CREATED",
      customerId: "00000000-0000-4000-8000-000000000001",
      q: "SO-2026",
      page: 2,
      pageSize: 50,
    });
  });

  it("trims and caps the search term", () => {
    expect(normalizeSearchTerm("  SO-1  ")).toBe("SO-1");
    expect(normalizeSearchTerm("x".repeat(300))).toHaveLength(MAX_SEARCH_LENGTH);
    expect(toOrdersListQuery({ ...empty, q: "   " }, 1, 20)).toEqual({ page: 1, pageSize: 20 });
  });

  it("detects active filters, including a pending search term", () => {
    expect(hasActiveFilters(empty)).toBe(false);
    expect(hasActiveFilters({ status: "SHIPPED", customerId: "", q: "" })).toBe(true);
    expect(hasActiveFilters({ ...empty, q: "  SO  " })).toBe(true);
  });
});

describe("order approval", () => {
  it("approves and rejects only PENDING_APPROVAL orders", () => {
    expect(canApproveOrder({ status: "PENDING_APPROVAL" })).toBe(true);
    expect(canRejectOrder({ status: "PENDING_APPROVAL" })).toBe(true);
    for (const status of ["DRAFT", "CREATED", "ALLOCATED", "SHIPPED", "DELIVERED", "CANCELLED"] as const) {
      expect(canApproveOrder({ status })).toBe(false);
      expect(canRejectOrder({ status })).toBe(false);
    }
  });

  it("limits the rejection reason to the backend maximum", () => {
    expect(isRejectReasonValid("")).toBe(true);
    expect(isRejectReasonValid("x".repeat(MAX_REJECT_REASON))).toBe(true);
    expect(isRejectReasonValid("x".repeat(MAX_REJECT_REASON + 1))).toBe(false);
    expect(isRejectReasonValid("  x  ")).toBe(true);
  });

  it("builds the reject payload and omits blank reasons", () => {
    expect(toRejectInput("")).toEqual({});
    expect(toRejectInput("   ")).toEqual({});
    expect(toRejectInput("  price mismatch ")).toEqual({ reason: "price mismatch" });
    expect(toRejectInput("x".repeat(MAX_REJECT_REASON + 1))).toBeNull();
  });
});

describe("order priority", () => {
  it("only allows priority edits while the order is CREATED", () => {
    expect(canEditPriority({ status: "CREATED" })).toBe(true);
    for (const status of ["DRAFT", "PENDING_APPROVAL", "ALLOCATED", "SHIPPED", "DELIVERED", "CANCELLED"] as const) {
      expect(canEditPriority({ status })).toBe(false);
    }
  });

  it("parses integers from 0 to the backend maximum", () => {
    expect(parsePriorityInput("0")).toBe(0);
    expect(parsePriorityInput(" 42 ")).toBe(42);
    expect(parsePriorityInput(String(MAX_ORDER_PRIORITY))).toBe(MAX_ORDER_PRIORITY);
    expect(parsePriorityInput(String(MAX_ORDER_PRIORITY + 1))).toBeNull();
    expect(parsePriorityInput("-1")).toBeNull();
    expect(parsePriorityInput("1.5")).toBeNull();
    expect(parsePriorityInput("")).toBeNull();
    expect(parsePriorityInput("abc")).toBeNull();
  });

  it("detects real changes against the stored priority", () => {
    expect(isPriorityChange({ priority: 3 }, 3)).toBe(false);
    expect(isPriorityChange({ priority: undefined }, 0)).toBe(false);
    expect(isPriorityChange({ priority: 3 }, 4)).toBe(true);
    expect(isPriorityChange({ priority: 3 }, null)).toBe(false);
  });

  it("summarizes an allocate-batch response", () => {
    expect(summarizeAllocation({ allocated: [{}, {}], skipped: [] })).toEqual({ allocated: 2, skipped: [] });
    expect(
      summarizeAllocation({
        allocated: [],
        skipped: [{ id: "o1", reference: "ORD-1", reason: "insufficient stock" }],
      }),
    ).toEqual({ allocated: 0, skipped: [{ id: "o1", reference: "ORD-1", reason: "insufficient stock" }] });
  });
});

describe("validateSplit", () => {
  const order = {
    lines: [
      { id: "l1", itemId: "i1", itemName: "Milk", quantity: 5, batch: null, expiryDate: null },
      { id: "l2", itemId: "i2", itemName: "Cable", quantity: 4, batch: null, expiryDate: null },
    ],
  };

  it("builds the payload from positive quantities only", () => {
    expect(validateSplit(order, { l1: "2", l2: "0" })).toEqual({
      ok: true,
      lines: [{ lineId: "l1", quantity: 2 }],
    });
    expect(validateSplit(order, { l1: "2", l2: "3" })).toEqual({
      ok: true,
      lines: [
        { lineId: "l1", quantity: 2 },
        { lineId: "l2", quantity: 3 },
      ],
    });
  });

  it("treats blank inputs as zero", () => {
    expect(validateSplit(order, { l1: "", l2: "1" })).toEqual({
      ok: true,
      lines: [{ lineId: "l2", quantity: 1 }],
    });
  });

  it("rejects quantities above the line or non-integers", () => {
    expect(validateSplit(order, { l1: "6" })).toEqual({ ok: false, reason: "invalid" });
    expect(validateSplit(order, { l1: "1.5" })).toEqual({ ok: false, reason: "invalid" });
    expect(validateSplit(order, { l1: "-1" })).toEqual({ ok: false, reason: "invalid" });
  });

  it("requires at least one moved unit", () => {
    expect(validateSplit(order, { l1: "0", l2: "" })).toEqual({ ok: false, reason: "empty" });
  });

  it("keeps at least one unit on the original order", () => {
    expect(validateSplit(order, { l1: "5", l2: "4" })).toEqual({
      ok: false,
      reason: "noRemaining",
    });
    expect(validateSplit(order, { l1: "4", l2: "4" })).toEqual({
      ok: true,
      lines: [
        { lineId: "l1", quantity: 4 },
        { lineId: "l2", quantity: 4 },
      ],
    });
  });
});
