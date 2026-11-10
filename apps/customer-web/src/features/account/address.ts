export interface CustomerAddress {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
}

export interface AddressForm {
  label: string;
  line1: string;
  line2: string;
  city: string;
  postalCode: string;
  country: string;
  latitude: string;
  longitude: string;
}

export type AddressProblem = "required" | "latitude" | "longitude" | null;

export const REQUIRED_ADDRESS_FIELDS = ["label", "line1", "city", "country"] as const;
export type RequiredAddressField = (typeof REQUIRED_ADDRESS_FIELDS)[number];

export function isRequiredAddressField(field: keyof AddressForm): field is RequiredAddressField {
  return (REQUIRED_ADDRESS_FIELDS as readonly string[]).includes(field);
}

/** Required fields that are empty after trimming, in form order. */
export function missingAddressFields(form: AddressForm): RequiredAddressField[] {
  return REQUIRED_ADDRESS_FIELDS.filter((field) => !form[field].trim());
}

export const EMPTY_ADDRESS_FORM: AddressForm = {
  label: "",
  line1: "",
  line2: "",
  city: "",
  postalCode: "",
  country: "",
  latitude: "",
  longitude: "",
};

export function addressToForm(address: CustomerAddress): AddressForm {
  return {
    label: address.label,
    line1: address.line1,
    line2: address.line2 ?? "",
    city: address.city,
    postalCode: address.postalCode ?? "",
    country: address.country ?? "",
    latitude: address.latitude === null ? "" : String(address.latitude),
    longitude: address.longitude === null ? "" : String(address.longitude),
  };
}

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function addressProblem(form: AddressForm): AddressProblem {
  if (!form.label.trim() || !form.line1.trim() || !form.city.trim() || !form.country.trim()) {
    return "required";
  }
  if (form.latitude.trim()) {
    const latitude = numberOrNull(form.latitude);
    if (latitude === null || latitude < -90 || latitude > 90) return "latitude";
  }
  if (form.longitude.trim()) {
    const longitude = numberOrNull(form.longitude);
    if (longitude === null || longitude < -180 || longitude > 180) return "longitude";
  }
  return null;
}

export function addressCreateInput(form: AddressForm) {
  return {
    label: form.label.trim(),
    line1: form.line1.trim(),
    line2: form.line2.trim() || undefined,
    city: form.city.trim(),
    postalCode: form.postalCode.trim() || undefined,
    country: form.country.trim(),
    latitude: numberOrNull(form.latitude) ?? undefined,
    longitude: numberOrNull(form.longitude) ?? undefined,
  };
}

export function addressUpdateInput(form: AddressForm) {
  return {
    label: form.label.trim(),
    line1: form.line1.trim(),
    line2: form.line2.trim() || null,
    city: form.city.trim(),
    postalCode: form.postalCode.trim() || null,
    country: form.country.trim(),
    latitude: numberOrNull(form.latitude),
    longitude: numberOrNull(form.longitude),
  };
}
