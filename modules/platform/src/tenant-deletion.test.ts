import { describe, expect, it } from "vitest";
import { AppError } from "@logistics/contracts";
import {
  buildTenantDeletionPlan,
  type DiscoveredTable,
  type ForeignKeyEdge,
} from "./tenant-deletion.ts";

const TENANT = "00000000-0000-4000-8000-000000000001";

function table(schema: string, name: string, hasTenantId = true): DiscoveredTable {
  return { schema, name, hasTenantId };
}

function edge(
  childSchema: string,
  childTable: string,
  parentSchema: string,
  parentTable: string,
): ForeignKeyEdge {
  return { childSchema, childTable, parentSchema, parentTable };
}

describe("tenant deletion plan", () => {
  it("orders children before parents and keeps retained tables out", () => {
    const tables = [
      table("platform", "tenant", false),
      table("platform", "app_user"),
      table("platform", "user_role", false),
      table("platform", "audit_log"),
      table("platform", "tenant_deletion_request"),
      table("mdm", "customer"),
    ];
    const plan = buildTenantDeletionPlan(
      tables,
      [
        edge("platform", "app_user", "platform", "tenant"),
        edge("platform", "user_role", "platform", "app_user"),
      ],
      TENANT,
    );
    const names = plan.map((entry) => entry.qualifiedName);
    expect(names).toContain("platform.tenant");
    expect(names).toContain("platform.app_user");
    expect(names).toContain("platform.user_role");
    expect(names).toContain("mdm.customer");
    expect(names).not.toContain("platform.audit_log");
    expect(names).not.toContain("platform.tenant_deletion_request");
    expect(names.indexOf("platform.user_role")).toBeLessThan(names.indexOf("platform.app_user"));
    expect(names.indexOf("platform.app_user")).toBeLessThan(names.indexOf("platform.tenant"));
    expect(names[names.length - 1]).toBe("platform.tenant");
    const role = plan.find((entry) => entry.qualifiedName === "platform.user_role")!;
    expect(role.hasTenantId).toBe(false);
    expect(role.deleteSql).toContain("from platform.app_user where tenant_id = $1");
    expect(role.params).toEqual([TENANT]);
  });

  it("handles explicit no-tenant child tables and fail-closes on unknown ones", () => {
    const plan = buildTenantDeletionPlan(
      [
        table("orders", "sales_order"),
        table("orders", "sales_order_line", false),
        table("outbound", "pick_wave"),
        table("outbound", "shipment"),
        table("outbound", "pick_wave_shipment", false),
      ],
      [
        edge("orders", "sales_order_line", "orders", "sales_order"),
        edge("outbound", "pick_wave_shipment", "outbound", "pick_wave"),
        edge("outbound", "pick_wave_shipment", "outbound", "shipment"),
      ],
      TENANT,
    );
    const names = plan.map((entry) => entry.qualifiedName);
    expect(names.indexOf("orders.sales_order_line")).toBeLessThan(
      names.indexOf("orders.sales_order"),
    );
    expect(names.indexOf("outbound.pick_wave_shipment")).toBeLessThan(
      names.indexOf("outbound.pick_wave"),
    );
    expect(names.indexOf("outbound.pick_wave_shipment")).toBeLessThan(
      names.indexOf("outbound.shipment"),
    );

    expect(() =>
      buildTenantDeletionPlan([table("orders", "mystery_child", false)], [], TENANT),
    ).toThrowError(AppError);
    try {
      buildTenantDeletionPlan([table("orders", "mystery_child", false)], [], TENANT);
    } catch (error) {
      expect((error as AppError).message).toContain("orders.mystery_child");
      expect((error as AppError).message).toContain("missing a handler");
    }
  });

  it("rejects cyclic foreign key graphs", () => {
    expect(() =>
      buildTenantDeletionPlan(
        [table("mdm", "customer"), table("mdm", "carrier")],
        [edge("mdm", "customer", "mdm", "carrier"), edge("mdm", "carrier", "mdm", "customer")],
        TENANT,
      ),
    ).toThrowError(/cyclic foreign keys/);
  });
});
