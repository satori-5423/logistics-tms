import { describe, expect, it } from "vitest";
import {
  buildRejectNoteInput,
  canReviewChangeRequest,
  changeEntries,
  changeRequestStatusColor,
  CHANGE_REQUEST_STATUSES,
  formatChangeValue,
  listChangeRequestsQuery,
  REJECT_NOTE_MAX,
  userLabel,
} from "./changeRequests.ts";

describe("change request helpers", () => {
  it("only pending requests can be reviewed", () => {
    expect(canReviewChangeRequest({ status: "PENDING" })).toBe(true);
    expect(canReviewChangeRequest({ status: "APPROVED" })).toBe(false);
    expect(canReviewChangeRequest({ status: "REJECTED" })).toBe(false);
    expect(CHANGE_REQUEST_STATUSES).toEqual(["PENDING", "APPROVED", "REJECTED"]);
  });

  it("maps statuses to chip colors", () => {
    expect(changeRequestStatusColor("PENDING")).toBe("warning");
    expect(changeRequestStatusColor("APPROVED")).toBe("success");
    expect(changeRequestStatusColor("REJECTED")).toBe("error");
  });

  it("only sends a status filter when one is selected", () => {
    expect(listChangeRequestsQuery("all")).toEqual({});
    expect(listChangeRequestsQuery("PENDING")).toEqual({ status: "PENDING" });
  });

  it("formats readable key/value entries", () => {
    expect(
      changeEntries({
        name: "Aurora Retail",
        weightKg: 12,
        batchTracked: true,
        city: null,
        tags: ["a", "b"],
      }),
    ).toEqual([
      { key: "name", value: "Aurora Retail" },
      { key: "weightKg", value: "12" },
      { key: "batchTracked", value: "true" },
      { key: "city", value: "-" },
      { key: "tags", value: '["a","b"]' },
    ]);
    expect(formatChangeValue(undefined)).toBe("-");
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(formatChangeValue(cyclic)).toBe("[object Object]");
  });

  it("builds a reject note payload and trims it", () => {
    expect(buildRejectNoteInput("")).toEqual({ valid: true, input: { note: null } });
    expect(buildRejectNoteInput("   ")).toEqual({ valid: true, input: { note: null } });
    expect(buildRejectNoteInput("  wrong price ")).toEqual({
      valid: true,
      input: { note: "wrong price" },
    });
    expect(buildRejectNoteInput("x".repeat(REJECT_NOTE_MAX + 1))).toEqual({
      valid: false,
      input: null,
    });
  });

  it("prefers usernames over ids", () => {
    const names = new Map([["u1", "alice"]]);
    expect(userLabel("u1", names)).toBe("alice");
    expect(userLabel("u2", names)).toBe("u2");
    expect(userLabel(null, names)).toBe("-");
  });
});
