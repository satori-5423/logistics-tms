import { createTheme, darken, lighten, type Theme } from "@mui/material/styles";
import type { PublicBranding } from "@logistics/api-client";
import { theme as baseTheme } from "@logistics/ui-kit";

export const DEFAULT_BRAND_NAME = "Logistics TMS";

export interface Branding {
  tenantSlug: string;
  brandName: string;
  logoUrl: string | null;
  primaryColor: string | null;
  supportNote: string | null;
}

export const DEFAULT_BRANDING: Branding = {
  tenantSlug: "",
  brandName: DEFAULT_BRAND_NAME,
  logoUrl: null,
  primaryColor: null,
  supportNote: null,
};

/**
 * Only same-origin relative paths or http/https URLs are rendered as logos.
 * Protocol-relative, javascript:, data: and malformed values are rejected.
 */
export function sanitizeLogoUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") return trimmed;
  } catch {
    return null;
  }
  return null;
}

/** Accepts only exact 6-digit hex colors such as #1f4e8c. */
export function sanitizePrimaryColor(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : null;
}

export function normalizeBranding(value: PublicBranding | null | undefined): Branding {
  if (!value) return DEFAULT_BRANDING;
  const brandName = typeof value.brandName === "string" ? value.brandName.trim() : "";
  const supportNote = typeof value.supportNote === "string" ? value.supportNote.trim() : "";
  return {
    tenantSlug: typeof value.tenantSlug === "string" ? value.tenantSlug : "",
    brandName: brandName || DEFAULT_BRAND_NAME,
    logoUrl: sanitizeLogoUrl(value.logoUrl),
    primaryColor: sanitizePrimaryColor(value.primaryColor),
    supportNote: supportNote || null,
  };
}

/**
 * Overrides the shared theme's primary color while keeping readable contrast
 * and derived light/dark shades for hover and active states.
 */
export function brandingTheme(primaryColor: string | null | undefined): Theme {
  const color = sanitizePrimaryColor(primaryColor);
  if (!color) return baseTheme;
  return createTheme(baseTheme, {
    palette: {
      primary: {
        main: color,
        light: lighten(color, 0.2),
        dark: darken(color, 0.2),
        contrastText: baseTheme.palette.getContrastText(color),
      },
    },
  });
}

export function applyBrandTitle(doc: Pick<Document, "title">, brandName: string): void {
  doc.title = brandName || DEFAULT_BRAND_NAME;
}
