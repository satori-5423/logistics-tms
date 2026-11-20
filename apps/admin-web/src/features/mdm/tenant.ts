import type { TenantSettings, UpdateTenantSettingsInput } from "@logistics/api-client";

export interface TenantFormState {
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

export function tenantFormFrom(settings: TenantSettings): TenantFormState {
  return {
    name: settings.name,
    timezone: settings.timezone,
    currency: settings.currency,
    locale: settings.locale,
  };
}

export function isTenantFormValid(form: TenantFormState): boolean {
  return form.name.trim() !== "" && form.timezone.trim() !== "";
}

/**
 * Builds the PATCH body from the edits. Returns null when nothing changed or the
 * form is invalid, which also disables the save button.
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
  return Object.keys(update).length > 0 ? update : null;
}
