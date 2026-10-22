import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import { apiErrorCode, apiErrorKey, formatApiError } from "./messages.ts";

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server english text" } };
  return new ApiError(status, body);
}

const translate = (key: string) => key;

describe("apiErrorKey", () => {
  it("maps known API codes", () => {
    expect(apiErrorKey(apiError(409, "CONFLICT"))).toBe("errors.conflict");
    expect(apiErrorKey(apiError(404, "NOT_FOUND"))).toBe("errors.notFound");
  });

  it("honours per-page overrides", () => {
    expect(apiErrorKey(apiError(409, "CONFLICT"), { CONFLICT: "auth.registerConflict" })).toBe(
      "auth.registerConflict",
    );
  });

  it("falls back to the generic key for unknown or non-API errors", () => {
    expect(apiErrorKey(apiError(418, "TEAPOT"))).toBe("errors.unknown");
    expect(apiErrorKey(new Error("network down"))).toBe("errors.unknown");
    expect(apiErrorKey(undefined)).toBe("errors.unknown");
  });
});

describe("formatApiError", () => {
  it("never renders the server message", () => {
    expect(formatApiError(apiError(422, "VALIDATION_FAILED"), translate)).toBe("errors.validation");
    expect(formatApiError(new Error("server english text"), translate)).toBe("errors.unknown");
  });

  it("keeps the code for unknown API failures", () => {
    expect(formatApiError(apiError(418, "TEAPOT"), translate)).toBe("errors.unknown (TEAPOT)");
    expect(apiErrorCode(apiError(418, "TEAPOT"))).toBe("TEAPOT");
    expect(apiErrorCode(new Error("network down"))).toBeNull();
  });
});
