import { describe, expect, it } from "vitest";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  confirmPasswordProblem,
  isRequiredText,
  isValidEmail,
  passwordProblem,
} from "./validation.ts";

describe("isRequiredText", () => {
  it("rejects empty and whitespace-only values", () => {
    expect(isRequiredText("")).toBe(false);
    expect(isRequiredText("   ")).toBe(false);
  });

  it("accepts trimmed text and enforces the optional max", () => {
    expect(isRequiredText("  hello  ")).toBe(true);
    expect(isRequiredText("  hello  ", { max: 5 })).toBe(true);
    expect(isRequiredText("  hello!  ", { max: 5 })).toBe(false);
    expect(isRequiredText("abcdef", { max: 5 })).toBe(false);
  });
});

describe("isValidEmail", () => {
  it("accepts trimmed addresses with the expected shape", () => {
    expect(isValidEmail("alice@example.com")).toBe(true);
    expect(isValidEmail("  a.b+c@example.co.jp  ")).toBe(true);
  });

  it("rejects empty and malformed addresses", () => {
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("   ")).toBe(false);
    expect(isValidEmail("alice.example.com")).toBe(false);
    expect(isValidEmail("alice@example")).toBe(false);
    expect(isValidEmail("alice@")).toBe(false);
  });

  it("enforces the 200 character backend limit at the boundary", () => {
    const suffix = "@example.com";
    const local = "a".repeat(EMAIL_MAX_LENGTH - suffix.length);
    expect(isValidEmail(`${local}${suffix}`)).toBe(true);
    expect(isValidEmail(`a${local}${suffix}`)).toBe(false);
  });
});

describe("passwordProblem", () => {
  it("requires at least 8 characters", () => {
    expect(passwordProblem("")).toBe("tooShort");
    expect(passwordProblem("x".repeat(PASSWORD_MIN_LENGTH - 1))).toBe("tooShort");
    expect(passwordProblem("x".repeat(PASSWORD_MIN_LENGTH))).toBeNull();
  });

  it("caps passwords at 200 characters and does not trim spaces", () => {
    expect(passwordProblem("x".repeat(PASSWORD_MAX_LENGTH))).toBeNull();
    expect(passwordProblem("x".repeat(PASSWORD_MAX_LENGTH + 1))).toBe("tooLong");
    expect(passwordProblem("        ")).toBeNull();
  });
});

describe("confirmPasswordProblem", () => {
  it("returns mismatch only when the values differ", () => {
    expect(confirmPasswordProblem("secret123", "secret123")).toBeNull();
    expect(confirmPasswordProblem("secret123", "secret124")).toBe("mismatch");
  });
});
