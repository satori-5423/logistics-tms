import { describe, expect, it } from "vitest";
import type { DispatchMessage } from "@logistics/api-client";
import {
  normalizeDispatchMessage,
  sortDispatchMessages,
  validateDispatchMessage,
} from "./dispatch.ts";

const message = (
  id: string,
  createdAt: string,
  fromDriver = false,
): DispatchMessage => ({
  id,
  waybillNo: "WB-1",
  body: `body-${id}`,
  fromDriver,
  senderUserId: `user-${id}`,
  senderUsername: `user-${id}`,
  createdAt,
});

describe("dispatch message body", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizeDispatchMessage("  hello  ")).toBe("hello");
  });

  it("requires a non-empty message and caps it at 1000 characters", () => {
    expect(validateDispatchMessage("   ")).toBe("required");
    expect(validateDispatchMessage("hello")).toBeNull();
    expect(validateDispatchMessage("x".repeat(1000))).toBeNull();
    expect(validateDispatchMessage(` ${"x".repeat(1001)} `)).toBe("tooLong");
  });
});

describe("sortDispatchMessages", () => {
  it("orders oldest first with the id as a tie-breaker", () => {
    const sorted = sortDispatchMessages([
      message("b", "2026-12-15T10:00:00.000Z"),
      message("a", "2026-12-15T10:00:00.000Z"),
      message("c", "2026-12-15T09:00:00.000Z", true),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["c", "a", "b"]);
  });
});
