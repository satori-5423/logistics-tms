import { describe, expect, it, vi } from "vitest";
import { setLanguage } from "./index.ts";

describe("setLanguage", () => {
  it("switches the provided app instance", () => {
    const changeLanguage = vi.fn().mockResolvedValue(undefined);
    setLanguage({ changeLanguage }, "ja");
    expect(changeLanguage).toHaveBeenCalledWith("ja");
  });
});
