import { describe, expect, it } from "vitest";
import { hasPermission, permissionsFor } from "./auth.ts";

describe("permissionsFor", () => {
  it("gives admins every permission", () => {
    expect(permissionsFor(["admin"]).length).toBeGreaterThan(10);
  });

  it("merges permissions of multiple roles without duplicates", () => {
    const permissions = permissionsFor(["warehouse", "finance"]);
    expect(new Set(permissions).size).toBe(permissions.length);
    expect(permissions).toContain("warehouse:write");
    expect(permissions).toContain("billing:write");
  });

  it("keeps customer accounts without internal permissions", () => {
    expect(permissionsFor(["customer"])).toEqual([]);
  });
});

describe("hasPermission", () => {
  it("checks the resolved permission set", () => {
    const principal = {
      userId: "u1",
      tenantId: "t1",
      username: "staff",
      roles: ["staff" as const],
      permissions: permissionsFor(["staff"]),
    };
    expect(hasPermission(principal, "orders:write")).toBe(true);
    expect(hasPermission(principal, "platform:admin")).toBe(false);
  });
});
