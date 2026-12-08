import { describe, expect, it } from "vitest";
import { accountSummary } from "./summary.ts";

describe("accountSummary", () => {
  it("marks an account with a customer id as bound", () => {
    expect(accountSummary({ username: "acme", customerId: "11111111-2222-3333-4444-555555555555" })).toEqual({
      username: "acme",
      binding: "bound",
    });
  });

  it("marks an unbound account as pending", () => {
    expect(accountSummary({ username: "new-user" })).toEqual({
      username: "new-user",
      binding: "pending",
    });
  });
});
