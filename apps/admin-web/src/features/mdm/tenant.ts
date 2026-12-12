import type { TenantSettings, UpdateTenantSettingsInput } from "@logistics/api-client";

export const BRAND_NAME_MAX = 100;
export const LOGO_URL_MAX = 500;
export const SUPPORT_NOTE_MAX = 500;

export interface TenantFormState {
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  brandName: string;
  logoUrl: string;
  primaryColor: string;
  supportNote: string;
}

export interface TenantBrandingErrors {
  brandName: boolean;
  logoUrl: boolean;
  primaryColor: boolean;
  supportNote: boolean;
}

export function tenantFormFrom(settings: TenantSettings): TenantFormState {
  return {
    name: settings.name,
    timezone: settings.timezone,
    currency: settings.currency,
    locale: settings.locale,
    brandName: settings.brandName ?? "",
    logoUrl: settings.logoUrl ?? "",
    primaryColor: settings.primaryColor ?? "",
    supportNote: settings.supportNote ?? "",
  };
}

/**
 * Accepts http(s) URLs or site-relative paths that start with a single slash.
 * Protocol-relative URLs ("//host/...") are rejected so the link stays same-origin.
 */
export function isValidLogoUrl(value: string): boolean {
  const text = value.trim();
  if (text === "" || text.length > LOGO_URL_MAX) return false;
  if (text.startsWith("/")) return !text.startsWith("//");
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Accepts a six-digit hex color; the backend/portal expects #RRGGBB. */
export function isValidPrimaryColor(value: string): boolean {
  const text = value.trim();
  return text === "" || /^#[0-9a-fA-F]{6}$/.test(text);
}

export function tenantBrandingErrors(
  form: Pick<TenantFormState, "brandName" | "logoUrl" | "primaryColor" | "supportNote">,
): TenantBrandingErrors {
  const brandName = form.brandName.trim();
  const logoUrl = form.logoUrl.trim();
  const primaryColor = form.primaryColor.trim();
  const supportNote = form.supportNote.trim();
  return {
    brandName: brandName.length > BRAND_NAME_MAX,
    logoUrl:
      logoUrl !== "" && (logoUrl.length > LOGO_URL_MAX || !isValidLogoUrl(logoUrl)),
    primaryColor: !isValidPrimaryColor(primaryColor),
    supportNote: supportNote.length > SUPPORT_NOTE_MAX,
  };
}

export function hasTenantBrandingErrors(errors: TenantBrandingErrors): boolean {
  return errors.brandName || errors.logoUrl || errors.primaryColor || errors.supportNote;
}

export function isTenantFormValid(form: TenantFormState): boolean {
  return (
    form.name.trim() !== "" &&
    form.timezone.trim() !== "" &&
    !hasTenantBrandingErrors(tenantBrandingErrors(form))
  );
}

function nullable(value: string): string | null {
  const text = value.trim();
  return text === "" ? null : text;
}

/**
 * Builds the PATCH body from the edits. Returns null when nothing changed or the
 * form is invalid, which also disables the save button. Empty branding inputs
 * clear previously stored values with null.
 */
export function buildTenantUpdate(
  settings: TenantSettings,
  form: TenantFormState,
): UpdateTenantSettingsInput | null {
  if (!isTenantFormValid(form)) return null;
  const update: UpdateTenantSettingsInput = {};
  const name = form.name.trim();
  if (name !== settings.name) update.name = name;
  if (form.timezone !== settings.timezone) update.timezone = form.timezone;
  if (form.currency !== settings.currency) update.currency = form.currency;
  if (form.locale !== settings.locale) update.locale = form.locale;

  const brandName = nullable(form.brandName);
  if (brandName !== (settings.brandName ?? null)) update.brandName = brandName;
  const logoUrl = nullable(form.logoUrl);
  if (logoUrl !== (settings.logoUrl ?? null)) update.logoUrl = logoUrl;
  const primaryColor = nullable(form.primaryColor);
  if (primaryColor !== (settings.primaryColor ?? null)) update.primaryColor = primaryColor;
  const supportNote = nullable(form.supportNote);
  if (supportNote !== (settings.supportNote ?? null)) update.supportNote = supportNote;

  return Object.keys(update).length > 0 ? update : null;
}
