import { describe, expect, it } from "vitest";
import { visibleMdmTabs } from "./tabs.ts";

describe("visibleMdmTabs", () => {
  it("shows customers, items, rates and duplicates to every reader", () => {
    expect(visibleMdmTabs(false)).toEqual(["customers", "items", "rates", "duplicates"]);
  });

  it("adds pending accounts for platform admins", () => {
    expect(visibleMdmTabs(true)).toEqual([
      "customers",
      "items",
      "rates",
      "duplicates",
      "accounts",
    ]);
  });

  it("never exposes a settings tab (tenant settings live on /settings)", () => {
    expect(visibleMdmTabs(true)).not.toContain("settings" as never);
    expect(visibleMdmTabs(false)).not.toContain("settings" as never);
  });
});
