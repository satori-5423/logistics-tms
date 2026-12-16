import { describe, expect, it } from "vitest";
import type { AppConfig, Db } from "@logistics/contracts";
import { platformModule } from "./module.ts";
import { PlatformPortService } from "./ports.ts";

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "postgres://unused",
  jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
  corsOrigins: [],
  defaultTenantId: "00000000-0000-4000-8000-000000000001",
  defaultTenantSlug: "platform-port-test",
  publicTrackingEnabled: false,
};

function fakeDb(rows: Array<Record<string, unknown>>) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return { rows, rowCount: rows.length };
    },
  } as unknown as Db;
  return { db, calls };
}

describe("platform port", () => {
  it("queries all platform customer reference tables with tenant and customer ids", async () => {
    const { db, calls } = fakeDb([{ has_references: true }]);
    const service = new PlatformPortService(db);
    const tenantId = "00000000-0000-4000-8000-000000000010";
    const customerId = "00000000-0000-4000-8000-000000000020";

    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(true);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toEqual([tenantId, customerId]);
    expect(calls[0]?.sql).toContain("platform.app_user");
    expect(calls[0]?.sql).toContain("platform.api_key");
    expect(calls[0]?.sql).toContain("platform.support_ticket");
    expect(calls[0]?.sql).toContain("tenant_id = $1 and customer_id = $2");
  });

  it("returns false when the query reports no references or no row", async () => {
    const falseDb = fakeDb([{ has_references: false }]).db;
    await expect(
      new PlatformPortService(falseDb).hasCustomerReferences(
        "00000000-0000-4000-8000-000000000010",
        "00000000-0000-4000-8000-000000000020",
      ),
    ).resolves.toBe(false);

    const emptyDb = fakeDb([]).db;
    await expect(
      new PlatformPortService(emptyDb).hasCustomerReferences(
        "00000000-0000-4000-8000-000000000010",
        "00000000-0000-4000-8000-000000000020",
      ),
    ).resolves.toBe(false);
  });

  it("exports the optional platform port from module createPorts", () => {
    const { db } = fakeDb([]);
    const base = {
      db,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
    };
    const ports = platformModule.createPorts?.(base, {});
    expect(ports?.platform).toBeInstanceOf(PlatformPortService);
    expect(typeof ports?.platform?.hasCustomerReferences).toBe("function");
  });
});
