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

describeWithDb("TransportPort.hasCustomerReferences", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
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
    expect(typeof ports.transport?.hasCustomerReferences).toBe("function");
    transport = ports.transport!;
  });

  afterEach(async () => {
    await deleteTransportTenantData(pool, [tenantId, otherTenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("returns true when the customer has a waybill in the tenant", async () => {
    const customerId = randomUUID();
    await insertWaybillRow(pool, tenantId, { customerId });
    await insertWaybillRow(pool, tenantId, { customerId });

    expect(await transport.hasCustomerReferences!(tenantId, customerId)).toBe(true);
  });

  it("returns false when there are no waybills for the customer", async () => {
    const referencedCustomer = randomUUID();
    await insertWaybillRow(pool, tenantId, { customerId: referencedCustomer });

    expect(await transport.hasCustomerReferences!(tenantId, randomUUID())).toBe(false);
  });

  it("isolates tenants with the same customer id", async () => {
    const customerId = randomUUID();
    await insertWaybillRow(pool, otherTenantId, { customerId });

    expect(await transport.hasCustomerReferences!(tenantId, customerId)).toBe(false);
    expect(await transport.hasCustomerReferences!(otherTenantId, customerId)).toBe(true);
  });
});
