import { describe, expect, it } from "vitest";
import { formatRoles, PENDING_ACCOUNT_LIMIT, toPendingUsersQuery } from "./accounts.ts";

describe("pending account query", () => {
  it("always filters on the pending status", () => {
    expect(toPendingUsersQuery("")).toEqual({ status: "pending" });
  });

  it("trims the search term", () => {
    expect(toPendingUsersQuery("  alice ")).toEqual({ status: "pending", q: "alice" });
  });

  it("caps the search term at the API limit", () => {
    expect(toPendingUsersQuery("x".repeat(300)).q).toHaveLength(200);
  });

  it("exposes the endpoint row limit", () => {
    expect(PENDING_ACCOUNT_LIMIT).toBe(200);
  });
});

describe("formatRoles", () => {
  it("joins roles for display", () => {
    expect(formatRoles(["customer", "viewer"])).toBe("customer, viewer");
    expect(formatRoles([])).toBe("");
  });
});
