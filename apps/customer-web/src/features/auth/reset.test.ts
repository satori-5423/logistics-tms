import { describe, expect, it } from "vitest";
import { passwordProblem, resetTokenFromSearch } from "./reset.ts";

describe("resetTokenFromSearch", () => {
  it("reads resetToken and the short token alias", () => {
    expect(resetTokenFromSearch("?resetToken=abc123")).toBe("abc123");
    expect(resetTokenFromSearch("?token=xyz")).toBe("xyz");
    expect(resetTokenFromSearch("?resetToken=abc123&token=xyz")).toBe("abc123");
  });

  it("returns null when the query has no token", () => {
    expect(resetTokenFromSearch("")).toBeNull();
    expect(resetTokenFromSearch("?foo=bar")).toBeNull();
  });
});

describe("passwordProblem", () => {
  it("rejects short passwords before checking the confirmation", () => {
    expect(passwordProblem("short", "different")).toBe("tooShort");
  });

  it("rejects a mismatched confirmation", () => {
    expect(passwordProblem("long-enough", "long-enoug")).toBe("mismatch");
  });

  it("accepts a matching password of at least 8 characters", () => {
    expect(passwordProblem("long-enough", "long-enough")).toBeNull();
  });
});
