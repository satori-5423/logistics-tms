import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ModuleBase, MdmPort, Ports, ReferencePort, TransportPort } from "@logistics/contracts";
import { transportModule } from "./module.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("TransportPort.getDriverUserId", () => {
  const tenantId = randomUUID();
  let pool: pg.Pool;
  let transport: TransportPort;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }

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
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(
    waybillNo: string,
    driverUserId: string | null,
    scopeTenantId = tenantId,
  ): Promise<void> {
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery, driver_user_id,
          selection_strategy, selection_reason)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', 'Shanghai', 'Ningbo', null, $8, 'CALLER', 'test')`,
      [
        randomUUID(),
        scopeTenantId,
        waybillNo,
        randomUUID(),
        randomUUID(),
        randomUUID(),
        "Carrier",
        driverUserId,
      ],
    );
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
