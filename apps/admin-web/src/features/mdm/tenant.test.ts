import { describe, expect, it } from "vitest";
import type { TenantSettings } from "@logistics/api-client";
import {
  BRAND_NAME_MAX,
  buildTenantUpdate,
  isTenantFormValid,
  isValidLogoUrl,
  isValidPrimaryColor,
  LOGO_URL_MAX,
  SUPPORT_NOTE_MAX,
  tenantBrandingErrors,
  tenantFormFrom,
} from "./tenant.ts";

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
      brandName: "",
      logoUrl: "",
      primaryColor: "",
      supportNote: "",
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
        ...tenantFormFrom(settings),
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

describe("tenant branding settings", () => {
  const branded: TenantSettings = {
    ...settings,
    brandName: "Acme Logistics",
    logoUrl: "https://cdn.example.com/logo.png",
    primaryColor: "#1565C0",
    supportNote: "Call support",
  };

  it("maps stored branding values and null defaults into the form", () => {
    expect(tenantFormFrom(branded)).toMatchObject({
      brandName: "Acme Logistics",
      logoUrl: "https://cdn.example.com/logo.png",
      primaryColor: "#1565C0",
      supportNote: "Call support",
    });
    expect(tenantFormFrom(settings)).toMatchObject({
      brandName: "",
      logoUrl: "",
      primaryColor: "",
      supportNote: "",
    });
  });

  it("sends only edited branding fields and trims them", () => {
    const form = tenantFormFrom(branded);
    expect(
      buildTenantUpdate(branded, {
        ...form,
        brandName: "  Acme Freight ",
        supportNote: "  New note  ",
      }),
    ).toEqual({
      brandName: "Acme Freight",
      supportNote: "New note",
    });
  });

  it("maps cleared branding inputs back to null", () => {
    const form = tenantFormFrom(branded);
    expect(
      buildTenantUpdate(branded, {
        ...form,
        brandName: " ",
        logoUrl: "",
        primaryColor: "",
        supportNote: "",
      }),
    ).toEqual({
      brandName: null,
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });
  });

  it("does not send branding fields that are already null and still empty", () => {
    expect(buildTenantUpdate(settings, tenantFormFrom(settings))).toBeNull();
  });

  it("accepts empty or valid colors and URLs", () => {
    expect(isValidPrimaryColor("")).toBe(true);
    expect(isValidPrimaryColor(" #1565C0 ")).toBe(true);
    expect(isValidPrimaryColor("#1565c0")).toBe(true);
    expect(isValidPrimaryColor("#12345")).toBe(false);
    expect(isValidPrimaryColor("1565C0")).toBe(false);
    expect(isValidPrimaryColor("#GGGGGG")).toBe(false);

    expect(isValidLogoUrl("")).toBe(false);
    expect(isValidLogoUrl("https://cdn.example.com/logo.png")).toBe(true);
    expect(isValidLogoUrl("http://cdn.example.com/logo.png")).toBe(true);
    expect(isValidLogoUrl("/logo.png")).toBe(true);
    expect(isValidLogoUrl("/assets/brand/logo.svg")).toBe(true);
    expect(isValidLogoUrl(" /logo.png ")).toBe(true);
    expect(isValidLogoUrl("//cdn.example.com/logo.png")).toBe(false);
    expect(isValidLogoUrl("relative/logo.png")).toBe(false);
    expect(isValidLogoUrl("ftp://cdn.example.com/logo.png")).toBe(false);
    expect(isValidLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isValidLogoUrl("not a url")).toBe(false);
    expect(isValidLogoUrl(`https://x.test/${"a".repeat(LOGO_URL_MAX)}`)).toBe(false);
    expect(isValidLogoUrl(`/${"a".repeat(LOGO_URL_MAX)}`)).toBe(false);
  });

  it("flags invalid branding fields and blocks updates", () => {
    const form = tenantFormFrom(branded);
    const invalid = {
      ...form,
      brandName: "x".repeat(BRAND_NAME_MAX + 1),
      logoUrl: "not a url",
      primaryColor: "red",
      supportNote: "y".repeat(SUPPORT_NOTE_MAX + 1),
    };
    expect(tenantBrandingErrors(invalid)).toEqual({
      brandName: true,
      logoUrl: true,
      primaryColor: true,
      supportNote: true,
    });
    expect(isTenantFormValid(invalid)).toBe(false);
    expect(buildTenantUpdate(branded, invalid)).toBeNull();
  });
});
