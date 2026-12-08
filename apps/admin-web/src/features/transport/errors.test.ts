import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { isForbidden } from "./errors.ts";

function apiError(status: number, code: string): ApiError {
  return new ApiError(status, { error: { code, message: "server message" } });
}

describe("isForbidden", () => {
  it("recognizes API permission failures", () => {
    expect(isForbidden(apiError(403, "FORBIDDEN"))).toBe(true);
  });

  it("ignores other API and non-API errors", () => {
    expect(isForbidden(apiError(500, "INTERNAL"))).toBe(false);
    expect(isForbidden(apiError(401, "UNAUTHORIZED"))).toBe(false);
    expect(isForbidden(new Error("missing permission: transport:read"))).toBe(false);
    expect(isForbidden(null)).toBe(false);
  });
});
