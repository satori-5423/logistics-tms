import { describe, expect, it, vi } from "vitest";
import {
  buildRejectNoteInput,
  canReviewChangeRequest,
  changeEntries,
  changeRequestStatusColor,
  CHANGE_REQUEST_STATUSES,
  formatChangeValue,
  handleRejectEscape,
  isEscapeDismiss,
  listChangeRequestsQuery,
  REJECT_NOTE_MAX,
  shouldCloseRejectDialog,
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

describe("reject dialog escape handling", () => {
  it("dismisses on Escape unless the reject is pending or an IME is composing", () => {
    expect(isEscapeDismiss({ key: "Escape" }, false)).toBe(true);
    expect(isEscapeDismiss({ key: "Escape" }, true)).toBe(false);
    expect(isEscapeDismiss({ key: "Escape", isComposing: true }, false)).toBe(false);
    expect(isEscapeDismiss({ key: "Escape", keyCode: 229 }, false)).toBe(false);
    expect(isEscapeDismiss({ key: "Enter" }, false)).toBe(false);
  });

  it("invokes the close callback only when Escape should dismiss", () => {
    const onClose = vi.fn();
    expect(handleRejectEscape({ key: "Escape" }, false, onClose)).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    expect(handleRejectEscape({ key: "Escape" }, true, onClose)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    expect(handleRejectEscape({ key: "Escape", isComposing: true }, false, onClose)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("applies the pending guard to cancel, escape and backdrop closes", () => {
    expect(shouldCloseRejectDialog("escapeKeyDown", false)).toBe(true);
    expect(shouldCloseRejectDialog("backdropClick", false)).toBe(true);
    expect(shouldCloseRejectDialog("cancel", false)).toBe(true);
    expect(shouldCloseRejectDialog("escapeKeyDown", true)).toBe(false);
    expect(shouldCloseRejectDialog("backdropClick", true)).toBe(false);
    expect(shouldCloseRejectDialog("cancel", true)).toBe(false);
    expect(shouldCloseRejectDialog("somethingElse", false)).toBe(false);
  });
});
