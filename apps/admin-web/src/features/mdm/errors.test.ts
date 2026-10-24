import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { errorCodeOf, errorMessageOf, isForbidden } from "./errors.ts";

describe("mdm error helpers", () => {
  it("reads the code and message of an ApiError", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission: platform:admin" } });
    expect(errorCodeOf(error)).toBe("FORBIDDEN");
    expect(errorMessageOf(error)).toBe("missing permission: platform:admin");
  });

  it("falls back for non-API errors", () => {
    expect(errorCodeOf(new Error("boom"))).toBeUndefined();
    expect(errorMessageOf("boom")).toBe("boom");
  });

  it("flags permission failures", () => {
    expect(isForbidden(new ApiError(403, { error: { code: "FORBIDDEN", message: "nope" } }))).toBe(true);
    expect(isForbidden(new ApiError(404, { error: { code: "NOT_FOUND", message: "gone" } }))).toBe(false);
    expect(isForbidden(new Error("boom"))).toBe(false);
  });
});
