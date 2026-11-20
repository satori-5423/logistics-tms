import { describe, expect, it } from "vitest";
import type { TenantSettings } from "@logistics/api-client";
import { buildTenantUpdate, isTenantFormValid, tenantFormFrom } from "./tenant.ts";

const settings: TenantSettings = {
  id: "t1",
  slug: "demo",
  name: "Demo Logistics",
  timezone: "Asia/Shanghai",
  currency: "CNY",
  locale: "zh-CN",
};

describe("tenant settings form", () => {
  it("maps the tenant into form values", () => {
    expect(tenantFormFrom(settings)).toEqual({
      name: "Demo Logistics",
      timezone: "Asia/Shanghai",
      currency: "CNY",
      locale: "zh-CN",
    });
  });

  it("requires a name and a time zone", () => {
    expect(isTenantFormValid(tenantFormFrom(settings))).toBe(true);
    expect(isTenantFormValid({ ...tenantFormFrom(settings), name: "  " })).toBe(false);
    expect(isTenantFormValid({ ...tenantFormFrom(settings), timezone: "" })).toBe(false);
  });

  it("returns null when nothing changed", () => {
    expect(buildTenantUpdate(settings, tenantFormFrom(settings))).toBeNull();
  });

  it("sends only the edited fields and trims the name", () => {
    expect(
      buildTenantUpdate(settings, {
        name: "  New Name ",
        timezone: "UTC",
        currency: "USD",
        locale: "en",
      }),
    ).toEqual({ name: "New Name", timezone: "UTC", currency: "USD", locale: "en" });
    expect(
      buildTenantUpdate(settings, { ...tenantFormFrom(settings), timezone: "UTC" }),
    ).toEqual({ timezone: "UTC" });
  });

  it("returns null for invalid forms", () => {
    expect(buildTenantUpdate(settings, { ...tenantFormFrom(settings), name: "" })).toBeNull();
  });
});
