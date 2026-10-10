import { describe, expect, it } from "vitest";
import { AppError, formatReference, pageOf } from "./common.ts";

describe("formatReference", () => {
  it("pads the sequence to six digits", () => {
    expect(formatReference("ORD", 2026, 1)).toBe("ORD-2026-000001");
    expect(formatReference("WB", 2026, 123456)).toBe("WB-2026-123456");
  });
});

describe("AppError", () => {
  it("maps error codes to http status codes", () => {
    expect(new AppError("NOT_FOUND", "missing").status).toBe(404);
    expect(new AppError("CONFLICT", "dup").status).toBe(409);
    expect(new AppError("VALIDATION_FAILED", "bad").status).toBe(400);
    expect(new AppError("INTERNAL", "boom").status).toBe(500);
  });
});

describe("pageOf", () => {
  it("keeps pagination metadata", () => {
    expect(pageOf([1, 2], 2, 2, 10)).toEqual({ items: [1, 2], page: 2, pageSize: 2, total: 10 });
  });
});
