import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { ModuleBase, MdmPort, Ports, ReferencePort, TransportPort } from "@logistics/contracts";
import { transportModule } from "./module.ts";
import {
  createTestPool,
  deleteTransportTenantData,
  describeWithDb,
  insertWaybillRow,
  prepareTransportDatabase,
} from "./test-support.ts";

describeWithDb("TransportPort.getDriverUserId", () => {
  const tenantId = randomUUID();
  let pool: Pool;
  let transport: TransportPort;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);

    // Build the port through the module object so the wiring itself is covered.
    const reference: ReferencePort = { next: async () => 1 };
    const base = {
      db: pool,
      events: { publish: async () => undefined },
    } as unknown as ModuleBase;
    const ports = transportModule.createPorts!(base, {
      reference,
      mdm: {} as MdmPort,
    } as Partial<Ports>);
    expect(typeof ports.transport?.getDriverUserId).toBe("function");
    transport = ports.transport!;
  });

  afterEach(async () => {
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(
    waybillNo: string,
    driverUserId: string | null,
    scopeTenantId = tenantId,
  ): Promise<void> {
    await insertWaybillRow(pool, scopeTenantId, { waybillNo, driverUserId });
  }

  it("returns the assigned driver", async () => {
    const waybillNo = "WB-LOOKUP-ASSIGNED";
    const driverUserId = randomUUID();
    await insertWaybill(waybillNo, driverUserId);

    expect(await transport.getDriverUserId!(tenantId, waybillNo)).toBe(driverUserId);
  });

  it("returns null when no driver is assigned", async () => {
    const waybillNo = "WB-LOOKUP-UNASSIGNED";
    await insertWaybill(waybillNo, null);

    expect(await transport.getDriverUserId!(tenantId, waybillNo)).toBeNull();
  });

  it("returns null for an unknown waybill", async () => {
    expect(await transport.getDriverUserId!(tenantId, "WB-LOOKUP-MISSING")).toBeNull();
  });

  it("returns null across tenants", async () => {
    const waybillNo = "WB-LOOKUP-SHARED";
    await insertWaybill(waybillNo, randomUUID(), randomUUID());

    expect(await transport.getDriverUserId!(tenantId, waybillNo)).toBeNull();
  });
});
