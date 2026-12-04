import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { isPermanentQueueError, queueErrorLabel, shouldEnqueueError } from "./queue-errors.ts";

describe("offline queue error classification", () => {
  it("enqueues network, timeout, throttle and 5xx failures", () => {
    expect(shouldEnqueueError(new TypeError("fetch failed"))).toBe(true);
    expect(shouldEnqueueError(new ApiError(500, null))).toBe(true);
    expect(shouldEnqueueError(new ApiError(408, null))).toBe(true);
    expect(shouldEnqueueError(new ApiError(429, null))).toBe(true);
  });

  it("treats other 4xx responses as permanent failures", () => {
    expect(shouldEnqueueError(new ApiError(422, null))).toBe(false);
    expect(isPermanentQueueError(new ApiError(422, null))).toBe(true);
    expect(isPermanentQueueError(new ApiError(400, null))).toBe(true);
    expect(isPermanentQueueError(new ApiError(401, null))).toBe(true);
    expect(isPermanentQueueError(new ApiError(500, null))).toBe(false);
    expect(isPermanentQueueError(new ApiError(408, null))).toBe(false);
    expect(isPermanentQueueError(new TypeError("network"))).toBe(false);
  });

  it("labels errors for display", () => {
    expect(queueErrorLabel(new ApiError(422, { error: { code: "VALIDATION_FAILED", message: "x" } }))).toBe(
      "422 VALIDATION_FAILED",
    );
    expect(queueErrorLabel(new TypeError("network"))).toBe("TypeError");
    expect(queueErrorLabel("bad")).toBe("network");
  });
});
