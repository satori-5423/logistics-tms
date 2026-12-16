import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Db, MdmPort } from "@logistics/contracts";
import { OrderMetricsService } from "./metrics-service.ts";

describe("OrderMetricsService.listCustomerOrderIds", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();

  function createService(rows: Array<{ id: string }>) {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return { rows };
      },
    } as unknown as Db;
    const service = new OrderMetricsService(db, {} as MdmPort);
    return { service, calls };
  }

  it("queries the tenant and customer with a default limit of 500", async () => {
    const { service, calls } = createService([{ id: "order-1" }, { id: "order-2" }]);

    const result = await service.listCustomerOrderIds(tenantId, customerId);
    expect(result).toEqual(["order-1", "order-2"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toEqual([tenantId, customerId, 500]);
    expect(calls[0]?.sql).toContain("where tenant_id = $1 and customer_id = $2");
    expect(calls[0]?.sql).toContain("order by created_at desc, id desc");
    expect(calls[0]?.sql).toContain("limit $3");
  });

  it("clamps explicit limits to 1..1000", async () => {
    const { service, calls } = createService([{ id: "order-1" }]);

    for (const [input, expected] of [
      [0, 1],
      [-10, 1],
      [1, 1],
      [42, 42],
      [12.9, 12],
      [1000, 1000],
      [1001, 1000],
      [Infinity, 1000],
      [Number.NaN, 500],
    ] as const) {
      await service.listCustomerOrderIds(tenantId, customerId, input);
      expect(calls.at(-1)?.params[2], String(input)).toBe(expected);
    }
  });

  it("returns an empty list without querying for a malformed customer id", async () => {
    const { service, calls } = createService([{ id: "order-1" }]);

    await expect(service.listCustomerOrderIds(tenantId, "not-a-uuid")).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("OrderMetricsService.hasCustomerReferences", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();

  function createService(rows: Array<{ has_references: boolean }>) {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return { rows };
      },
    } as unknown as Db;
    const service = new OrderMetricsService(db, {} as MdmPort);
    return { service, calls };
  }

  it("checks both orders and order templates scoped to the tenant and customer", async () => {
    const { service, calls } = createService([{ has_references: true }]);

    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toEqual([tenantId, customerId]);
    expect(calls[0]?.sql).toContain("from orders.sales_order");
    expect(calls[0]?.sql).toContain("from orders.order_template");
    expect(calls[0]?.sql).toContain("tenant_id = $1 and customer_id = $2");
  });

  it("returns false when neither table references the customer", async () => {
    const { service } = createService([{ has_references: false }]);

    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(false);
  });

  it("returns false without querying for a malformed customer id", async () => {
    const { service, calls } = createService([{ has_references: true }]);

    await expect(service.hasCustomerReferences(tenantId, "not-a-uuid")).resolves.toBe(false);
    expect(calls).toHaveLength(0);
  });
});
