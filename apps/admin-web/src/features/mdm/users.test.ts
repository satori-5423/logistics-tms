import { describe, expect, it } from "vitest";
import {
  canBindCustomer,
  EDITABLE_ROLES,
  editableRolesOf,
  isCustomerBindValid,
  isEditableRole,
  isSelfUser,
  mergeUserRoles,
  roleLabelKey,
  toUserListQuery,
} from "./users.ts";

describe("user role editing", () => {
  it("knows which roles the editor manages", () => {
    expect(EDITABLE_ROLES).toEqual(["staff", "warehouse", "finance", "admin"]);
    expect(isEditableRole("admin")).toBe(true);
    expect(isEditableRole("customer")).toBe(false);
    expect(isEditableRole("partner")).toBe(false);
  });

  it("merges selected roles while preserving customer/partner roles", () => {
    expect(mergeUserRoles(["warehouse"], ["staff", "customer"])).toEqual([
      "warehouse",
      "customer",
    ]);
    expect(mergeUserRoles([], ["partner"])).toEqual(["partner"]);
    expect(mergeUserRoles(["staff", "staff"], [])).toEqual(["staff"]);
    expect(mergeUserRoles([], [])).toEqual([]);
  });

  it("only selects the editable roles of a user", () => {
    expect(editableRolesOf({ roles: ["admin", "customer", "finance"] })).toEqual([
      "admin",
      "finance",
    ]);
  });
});

describe("user list filters", () => {
  it("drops the all status and blank search terms", () => {
    expect(toUserListQuery({ status: "all", q: "  " })).toEqual({});
    expect(toUserListQuery({ status: "active", q: "  alice " })).toEqual({
      status: "active",
      q: "alice",
    });
    expect(toUserListQuery({ status: "pending", q: "" })).toEqual({ status: "pending" });
  });
});

describe("customer binding", () => {
  it("requires a customer selection", () => {
    expect(isCustomerBindValid("c1")).toBe(true);
    expect(isCustomerBindValid(" ")).toBe(false);
  });
});

describe("role and binding guards", () => {
  it("detects the signed-in user", () => {
    expect(isSelfUser({ id: "u1" }, "u1")).toBe(true);
    expect(isSelfUser({ id: "u2" }, "u1")).toBe(false);
    expect(isSelfUser({ id: "u1" }, null)).toBe(false);
    expect(isSelfUser({ id: "u1" }, undefined)).toBe(false);
  });

  it("only offers customer binding to customer-related accounts", () => {
    expect(canBindCustomer({ roles: ["customer"], customerStatus: "active" })).toBe(true);
    expect(canBindCustomer({ roles: ["staff"], customerStatus: "pending" })).toBe(true);
    expect(canBindCustomer({ roles: ["admin"], customerStatus: "none" })).toBe(false);
    expect(canBindCustomer({ roles: [], customerStatus: "none" })).toBe(false);
  });
});

describe("roleLabelKey", () => {
  it("maps role codes to the settings role i18n namespace", () => {
    expect(roleLabelKey("staff")).toBe("settings.role.staff");
    expect(roleLabelKey("driver")).toBe("settings.role.driver");
    expect(roleLabelKey("auditor")).toBe("settings.role.auditor");
  });
});
