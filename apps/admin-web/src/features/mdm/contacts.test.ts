import { describe, expect, it } from "vitest";
import {
  contactFormFrom,
  EMPTY_CONTACT_FORM,
  isValidEmail,
  toCreateContactInput,
  toUpdateContactInput,
  validateContactForm,
  type CustomerContact,
} from "./contacts.ts";

const contact: CustomerContact = {
  id: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  name: "Alice",
  email: "alice@example.com",
  phone: null,
  title: "Buyer",
  isPrimary: true,
  createdAt: "2026-12-11T00:00:00.000Z",
};

describe("contact form", () => {
  it("maps a contact into the form", () => {
    expect(contactFormFrom(contact)).toEqual({
      name: "Alice",
      title: "Buyer",
      email: "alice@example.com",
      phone: "",
      isPrimary: true,
    });
  });

  it("requires a name", () => {
    expect(validateContactForm(EMPTY_CONTACT_FORM)).toBe("name");
    expect(validateContactForm({ ...EMPTY_CONTACT_FORM, name: "  " })).toBe("name");
  });

  it("accepts an empty optional email but rejects malformed ones", () => {
    expect(validateContactForm({ ...EMPTY_CONTACT_FORM, name: "Alice" })).toBeNull();
    expect(validateContactForm({ ...EMPTY_CONTACT_FORM, name: "Alice", email: "alice@example.com" })).toBeNull();
    expect(validateContactForm({ ...EMPTY_CONTACT_FORM, name: "Alice", email: "alice@" })).toBe("email");
  });

  it("recognises valid addresses", () => {
    expect(isValidEmail("a.b+c@example.co.jp")).toBe(true);
    expect(isValidEmail("  alice@example.com  ")).toBe(true);
    expect(isValidEmail("alice.example.com")).toBe(false);
    expect(isValidEmail("alice@example")).toBe(false);
  });
});

describe("contact payloads", () => {
  const form = {
    name: "  Alice  ",
    title: " Buyer ",
    email: " alice@example.com ",
    phone: " ",
    isPrimary: true,
  };

  it("trims values and omits empty optional fields on create", () => {
    expect(toCreateContactInput(form)).toEqual({
      name: "Alice",
      title: "Buyer",
      email: "alice@example.com",
      isPrimary: true,
    });
  });

  it("sends null for cleared optional fields on update", () => {
    expect(toUpdateContactInput(form)).toEqual({
      name: "Alice",
      title: "Buyer",
      email: "alice@example.com",
      phone: null,
      isPrimary: true,
    });
  });
});
