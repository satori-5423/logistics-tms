import { describe, expect, it } from "vitest";
import {
  EMPTY_ADDRESS_FORM,
  addressCreateInput,
  addressProblem,
  addressToForm,
  addressUpdateInput,
  isRequiredAddressField,
  missingAddressFields,
  type CustomerAddress,
} from "./address.ts";

const address: CustomerAddress = {
  id: "11111111-2222-3333-4444-555555555555",
  label: "Warehouse",
  line1: "1 Main Street",
  line2: null,
  city: "Shanghai",
  postalCode: null,
  country: "CN",
  latitude: 31.23,
  longitude: 121.47,
  createdAt: "2026-12-11T00:00:00.000Z",
};

describe("addressProblem", () => {
  it("requires label, line1, city and country", () => {
    expect(addressProblem(EMPTY_ADDRESS_FORM)).toBe("required");
    expect(addressProblem({ ...EMPTY_ADDRESS_FORM, label: "Home", line1: "1 Road", city: "Osaka" })).toBe(
      "required",
    );
    expect(
      addressProblem({ ...EMPTY_ADDRESS_FORM, label: "Home", line1: "1 Road", city: "Osaka", country: "JP" }),
    ).toBeNull();
  });
  it("validates optional coordinates", () => {
    const base = { ...EMPTY_ADDRESS_FORM, label: "Home", line1: "1 Road", city: "Osaka", country: "JP" };
    expect(addressProblem({ ...base, latitude: "91" })).toBe("latitude");
    expect(addressProblem({ ...base, latitude: "abc" })).toBe("latitude");
    expect(addressProblem({ ...base, longitude: "-181" })).toBe("longitude");
    expect(addressProblem({ ...base, latitude: "31.2", longitude: "121.4" })).toBeNull();
  });
});

describe("missingAddressFields", () => {
  it("lists every empty required field in form order", () => {
    expect(missingAddressFields(EMPTY_ADDRESS_FORM)).toEqual(["label", "line1", "city", "country"]);
  });

  it("ignores whitespace and keeps the remaining order", () => {
    const form = {
      ...EMPTY_ADDRESS_FORM,
      label: "  ",
      line1: "1 Road",
      city: "Osaka",
      country: "JP",
    };
    expect(missingAddressFields(form)).toEqual(["label"]);
  });

  it("identifies required field keys", () => {
    expect(isRequiredAddressField("label")).toBe(true);
    expect(isRequiredAddressField("country")).toBe(true);
    expect(isRequiredAddressField("line2")).toBe(false);
    expect(isRequiredAddressField("latitude")).toBe(false);
  });
});

describe("address mapping", () => {
  it("converts an address into a form and back", () => {
    const form = addressToForm(address);
    expect(form.line2).toBe("");
    expect(form.latitude).toBe("31.23");
    expect(addressCreateInput(form)).toEqual({
      label: "Warehouse",
      line1: "1 Main Street",
      line2: undefined,
      city: "Shanghai",
      postalCode: undefined,
      country: "CN",
      latitude: 31.23,
      longitude: 121.47,
    });
  });

  it("clears optional fields on update", () => {
    const form = { ...addressToForm(address), line2: "", postalCode: "", latitude: "", longitude: "" };
    expect(addressUpdateInput(form)).toMatchObject({
      line2: null,
      postalCode: null,
      latitude: null,
      longitude: null,
    });
  });
});
