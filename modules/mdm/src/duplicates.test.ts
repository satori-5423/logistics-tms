import { describe, expect, it } from "vitest";
import {
  detectCustomerDuplicates,
  normalizeEmail,
  normalizeName,
  normalizePhone,
  type DuplicateCustomer,
} from "./duplicates.ts";

const customers: DuplicateCustomer[] = [
  {
    id: "1",
    code: "C1",
    name: " Acme Ltd ",
    email: "Sales@Acme.com",
    phone: "+86-21-5555-0101",
  },
  {
    id: "2",
    code: "C2",
    name: "acme ltd",
    email: "sales@acme.com",
    phone: "862155550101",
  },
  { id: "3", code: "C3", name: "Beta", email: null, phone: null },
  { id: "4", code: "C4", name: "Acme Ltd", email: null, phone: "" },
];

describe("customer duplicate normalization", () => {
  it("normalizes names, emails and phones", () => {
    expect(normalizeName("  Acme Ltd ")).toBe("acme ltd");
    expect(normalizeEmail(" Sales@Acme.com ")).toBe("sales@acme.com");
    expect(normalizePhone("+86-21-5555-0101")).toBe("862155550101");
    expect(normalizePhone("abc")).toBe("");
    expect(normalizeName(null)).toBe("");
  });
});

describe("detectCustomerDuplicates", () => {
  it("groups customers by normalized name, email and phone", () => {
    const groups = detectCustomerDuplicates(customers);
    expect(groups.map((group) => [group.matchType, group.key])).toEqual([
      ["name", "acme ltd"],
      ["email", "sales@acme.com"],
      ["phone", "862155550101"],
    ]);
    expect(groups.find((group) => group.matchType === "name")?.customers.map((c) => c.id)).toEqual([
      "1",
      "2",
      "4",
    ]);
    expect(groups.find((group) => group.matchType === "email")?.customers.map((c) => c.id)).toEqual([
      "1",
      "2",
    ]);
    expect(groups.find((group) => group.matchType === "phone")?.customers.map((c) => c.id)).toEqual([
      "1",
      "2",
    ]);
  });

  it("ignores empty values and unique customers", () => {
    const groups = detectCustomerDuplicates([
      { id: "1", code: "C1", name: "Alpha", email: null, phone: null },
      { id: "2", code: "C2", name: "Beta", email: "", phone: "" },
    ]);
    expect(groups).toEqual([]);
  });

  it("caps the number of returned groups", () => {
    const pairs: DuplicateCustomer[] = [];
    for (let index = 0; index < 3; index += 1) {
      pairs.push({
        id: `a${index}`,
        code: `A${index}`,
        name: `Company ${index}`,
        email: null,
        phone: null,
      });
      pairs.push({
        id: `b${index}`,
        code: `B${index}`,
        name: ` company ${index} `,
        email: null,
        phone: null,
      });
    }
    expect(detectCustomerDuplicates(pairs, 2)).toHaveLength(2);
  });
});
