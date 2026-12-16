import type { Db } from "@logistics/contracts";
import { describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";

const TABLES = [
  "carrier_cost",
  "charge",
  "credit_note",
  "invoice",
  "margin_daily",
  "rate_card",
  "statement",
  "statement_schedule",
  "surcharge_rule",
];

function serviceWithRows(rows: Array<{ referenced: boolean }>, calls: Array<{ sql: string; params: unknown[] }>) {
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return { rows };
    },
  } as unknown as Db;
  return new BillingService(db, { publish: async () => undefined });
}

describe("BillingService.hasCustomerReferences", () => {
  it("checks all billing customer tables for the tenant and customer", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const service = serviceWithRows([{ referenced: true }], calls);

    expect(await service.hasCustomerReferences("tenant-1", "customer-1")).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params).toEqual(["tenant-1", "customer-1"]);
    for (const table of TABLES) {
      expect(calls[0]!.sql).toContain(`billing.${table}`);
    }
  });

  it("returns false when no reference exists", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const service = serviceWithRows([{ referenced: false }], calls);
    expect(await service.hasCustomerReferences("tenant-1", "customer-2")).toBe(false);
    const empty = serviceWithRows([], calls);
    expect(await empty.hasCustomerReferences("tenant-1", "customer-3")).toBe(false);
  });
});
