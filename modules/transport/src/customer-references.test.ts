import { describe, expect, it } from "vitest";
import type { Db, MdmPort, TransportPort } from "@logistics/contracts";
import { WaybillService } from "./waybill-service.ts";

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function serviceWithRows(rows: unknown[]): { service: WaybillService; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows, rowCount: rows.length };
    },
  } as unknown as Db;
  const service = new WaybillService(
    db,
    { next: async () => 1 },
    { publish: async () => undefined },
    {} as MdmPort,
  );
  return { service, queries };
}

describe("WaybillService.hasCustomerReferences", () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  const customerId = "22222222-2222-4222-8222-222222222222";

  it("is exposed as the optional TransportPort method", () => {
    const { service } = serviceWithRows([]);
    const port: TransportPort = service;
    expect(typeof port.hasCustomerReferences).toBe("function");
  });

  it("returns true when the waybill table reports a reference", async () => {
    const { service, queries } = serviceWithRows([{ exists: true }]);
    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(true);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toContain("transport.waybill");
    expect(queries[0]!.sql).toContain("customer_id");
    expect(queries[0]!.params).toEqual([tenantId, customerId]);
  });

  it("returns false when there is no reference or the query yields no rows", async () => {
    await expect(serviceWithRows([{ exists: false }]).service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(
      false,
    );
    await expect(serviceWithRows([]).service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(false);
  });
});
