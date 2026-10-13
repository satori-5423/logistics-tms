import { describe, expect, it } from "vitest";
import { accountSummary } from "./summary.ts";

describe("accountSummary", () => {
  it("marks a bound account and exposes the customer reference", () => {
    expect(accountSummary({ username: "acme", customerId: "11111111-2222-3333-4444-555555555555" })).toEqual({
      username: "acme",
      binding: "bound",
      customerReference: "11111111-2222-3333-4444-555555555555",
    });
  });

  it("marks an unbound account as pending without a reference", () => {
    expect(accountSummary({ username: "new-user" })).toEqual({
      username: "new-user",
      binding: "pending",
      customerReference: null,
    });
  });
});
