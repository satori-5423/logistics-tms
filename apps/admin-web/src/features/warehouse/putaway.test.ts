import { describe, expect, it } from "vitest";
import { parseQuantityInput } from "./putaway.ts";

describe("parseQuantityInput", () => {
  it("accepts positive whole numbers", () => {
    expect(parseQuantityInput("1")).toBe(1);
    expect(parseQuantityInput(" 25 ")).toBe(25);
  });

  it("rejects zero, negatives, fractions and text", () => {
    for (const value of ["0", "-1", "1.5", "abc", "", "1e3"]) {
      expect(parseQuantityInput(value)).toBeNull();
    }
  });
});
