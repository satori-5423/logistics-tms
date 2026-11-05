export interface CustomerContact {
  id: string;
  customerId: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  isPrimary: boolean;
  createdAt: string;
}

export interface ContactFormState {
  name: string;
  title: string;
  email: string;
  phone: string;
  isPrimary: boolean;
}

export const EMPTY_CONTACT_FORM: ContactFormState = {
  name: "",
  title: "",
  email: "",
  phone: "",
  isPrimary: false,
};

export function contactFormFrom(contact: CustomerContact): ContactFormState {
  return {
    name: contact.name,
    title: contact.title ?? "",
    email: contact.email ?? "",
    phone: contact.phone ?? "",
    isPrimary: contact.isPrimary,
  };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Empty is allowed because email is optional; anything else must look like an address. */
export function isValidEmail(value: string): boolean {
  const text = value.trim();
  return text === "" || EMAIL_PATTERN.test(text);
}

export type ContactFormError = "name" | "email";

/** Mirrors the backend validation for the fields the form can check up front. */
export function validateContactForm(form: ContactFormState): ContactFormError | null {
  if (form.name.trim() === "") return "name";
  if (!isValidEmail(form.email)) return "email";
  return null;
}

export interface CreateContactInput {
  name: string;
  email?: string;
  phone?: string;
  title?: string;
  isPrimary: boolean;
}

/** Create omits empty optional fields so the backend keeps its defaults. */
export function toCreateContactInput(form: ContactFormState): CreateContactInput {
  const name = form.name.trim();
  const email = form.email.trim();
  const phone = form.phone.trim();
  const title = form.title.trim();
  return {
    name,
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(title ? { title } : {}),
    isPrimary: form.isPrimary,
  };
}

export interface UpdateContactInput {
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  isPrimary: boolean;
}

/** Update sends null for cleared optional fields so they are removed. */
export function toUpdateContactInput(form: ContactFormState): UpdateContactInput {
  return {
    name: form.name.trim(),
    email: form.email.trim() || null,
    phone: form.phone.trim() || null,
    title: form.title.trim() || null,
    isPrimary: form.isPrimary,
  };
}
