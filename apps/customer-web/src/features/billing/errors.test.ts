import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import { isForbiddenError } from "./errors.ts";

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "denied" } };
  return new ApiError(status, body);
}

describe("isForbiddenError", () => {
  it("detects a 403 response", () => {
    expect(isForbiddenError(apiError(403, "FORBIDDEN"))).toBe(true);
  });

  it("detects a FORBIDDEN code even with another status", () => {
    expect(isForbiddenError(apiError(400, "FORBIDDEN"))).toBe(true);
  });

  it("ignores other API errors, plain errors and empty values", () => {
    expect(isForbiddenError(apiError(500, "INTERNAL"))).toBe(false);
    expect(isForbiddenError(new Error("boom"))).toBe(false);
    expect(isForbiddenError(null)).toBe(false);
    expect(isForbiddenError(undefined)).toBe(false);
  });
});
