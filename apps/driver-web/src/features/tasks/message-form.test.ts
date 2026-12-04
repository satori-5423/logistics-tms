import { describe, expect, it } from "vitest";
import type { DispatchMessage } from "@logistics/api-client";
import { messageProblem, normalizeMessage, sortMessages } from "./message-form.ts";

function message(id: string, createdAt: string): DispatchMessage {
  return {
    id,
    waybillNo: "WB-2026-000001",
    body: `body-${id}`,
    fromDriver: false,
    senderUserId: "u1",
    senderUsername: "dispatch",
    createdAt,
  };
}

describe("messageProblem", () => {
  it("requires non-empty trimmed content", () => {
    expect(messageProblem("")).toBe("required");
    expect(messageProblem("   ")).toBe("required");
  });

  it("limits messages to 1000 trimmed characters", () => {
    expect(messageProblem("a".repeat(1000))).toBeNull();
    expect(messageProblem(` ${"a".repeat(1000)} `)).toBeNull();
    expect(messageProblem("a".repeat(1001))).toBe("tooLong");
  });

  it("normalizes by trimming", () => {
    expect(normalizeMessage("  hello  ")).toBe("hello");
  });
});

describe("sortMessages", () => {
  it("orders messages ascending without mutating the input", () => {
    const items = [
      message("b", "2026-12-15T08:05:00.000Z"),
      message("a", "2026-12-15T08:00:00.000Z"),
      message("c", "2026-12-15T08:10:00.000Z"),
    ];
    expect(sortMessages(items).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(items.map((item) => item.id)).toEqual(["b", "a", "c"]);
  });
});
