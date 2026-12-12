import { describe, expect, it } from "vitest";
import { theme as baseTheme } from "@logistics/ui-kit";
import {
  applyBrandTitle,
  brandingTheme,
  DEFAULT_BRANDING,
  DEFAULT_BRAND_NAME,
  normalizeBranding,
  sanitizeLogoUrl,
  sanitizePrimaryColor,
} from "./branding.ts";

describe("sanitizeLogoUrl", () => {
  it("accepts http, https and same-origin relative paths", () => {
    expect(sanitizeLogoUrl("https://cdn.example.com/logo.svg")).toBe(
      "https://cdn.example.com/logo.svg",
    );
    expect(sanitizeLogoUrl("http://cdn.example.com/logo.png")).toBe(
      "http://cdn.example.com/logo.png",
    );
    expect(sanitizeLogoUrl("/icon.svg")).toBe("/icon.svg");
    expect(sanitizeLogoUrl("  /branding/logo.png  ")).toBe("/branding/logo.png");
  });

  it("rejects malicious, protocol-relative and malformed URLs", () => {
    expect(sanitizeLogoUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeLogoUrl("data:image/svg+xml,<svg />")).toBeNull();
    expect(sanitizeLogoUrl("//evil.example/logo.svg")).toBeNull();
    expect(sanitizeLogoUrl("/\\evil.example/logo.svg")).toBeNull();
    expect(sanitizeLogoUrl("ftp://cdn.example.com/logo.svg")).toBeNull();
    expect(sanitizeLogoUrl("https://cdn.example.com/lo go.svg")).toBeNull();
    expect(sanitizeLogoUrl("")).toBeNull();
    expect(sanitizeLogoUrl(null)).toBeNull();
    expect(sanitizeLogoUrl(undefined)).toBeNull();
  });
});

describe("sanitizePrimaryColor", () => {
  it("accepts only #RRGGBB values", () => {
    expect(sanitizePrimaryColor("#1f4e8c")).toBe("#1f4e8c");
    expect(sanitizePrimaryColor(" #AbCdEf ")).toBe("#AbCdEf");
    expect(sanitizePrimaryColor("#abc")).toBeNull();
    expect(sanitizePrimaryColor("red")).toBeNull();
    expect(sanitizePrimaryColor("rgb(1,2,3)")).toBeNull();
    expect(sanitizePrimaryColor("url(javascript:alert(1))")).toBeNull();
    expect(sanitizePrimaryColor(null)).toBeNull();
  });
});

describe("normalizeBranding", () => {
  it("falls back to the default brand when missing", () => {
    expect(normalizeBranding(null)).toEqual(DEFAULT_BRANDING);
    expect(normalizeBranding(undefined)).toEqual(DEFAULT_BRANDING);
    expect(normalizeBranding({ tenantSlug: "", brandName: "  ", logoUrl: null, primaryColor: null, supportNote: "  " })).toEqual(
      DEFAULT_BRANDING,
    );
  });

  it("keeps valid branding and sanitizes unsafe fields", () => {
    expect(
      normalizeBranding({
        tenantSlug: "acme",
        brandName: " Acme Freight ",
        logoUrl: "javascript:alert(1)",
        primaryColor: "red",
        supportNote: " Call 400-000 ",
      }),
    ).toEqual({
      tenantSlug: "acme",
      brandName: "Acme Freight",
      logoUrl: null,
      primaryColor: null,
      supportNote: "Call 400-000",
    });
  });
});

describe("brandingTheme", () => {
  it("returns the shared theme when no valid color is given", () => {
    expect(brandingTheme(null)).toBe(baseTheme);
    expect(brandingTheme("not-a-color").palette.primary.main).toBe(
      baseTheme.palette.primary.main,
    );
  });

  it("overrides primary.main and keeps readable contrast", () => {
    const theme = brandingTheme("#ffee00");
    expect(theme.palette.primary.main).toBe("#ffee00");
    expect(theme.palette.primary.contrastText).toBe(baseTheme.palette.getContrastText("#ffee00"));
    expect(theme.palette.background.default).toBe(baseTheme.palette.background.default);
    const dark = brandingTheme("#123456");
    expect(dark.palette.primary.main).toBe("#123456");
    expect(dark.palette.primary.contrastText).toBe(baseTheme.palette.getContrastText("#123456"));
  });
});

describe("applyBrandTitle", () => {
  it("sets document.title to the brand name with a default fallback", () => {
    const doc = { title: "Old" };
    applyBrandTitle(doc, "Acme Freight");
    expect(doc.title).toBe("Acme Freight");
    applyBrandTitle(doc, "");
    expect(doc.title).toBe(DEFAULT_BRAND_NAME);
  });
});
