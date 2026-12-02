import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import {
  createTestPool,
  createTransportTestApp,
  createWaybillLookup,
  deleteTransportTenantData,
  describeWithDb,
  insertWaybillRow,
  prepareTransportDatabase,
} from "./test-support.ts";

describeWithDb("waybill multi-stop routes", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read", "transport:write"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "stops-test",
    roles: ["staff"],
    permissions: [],
  };

  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);
  });

  beforeEach(async () => {
    permissions = ["transport:read", "transport:write"];

    app = await createTransportTestApp({
      pool,
      getPrincipal: () => ({ ...principal, permissions }),
      ports: { transport: createWaybillLookup(pool) },
    });
  });

  afterEach(async () => {
    await app.close();
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(scopeTenantId = tenantId, waybillNo = `WB-ST-${randomUUID().slice(0, 12)}`): Promise<string> {
    const row = await insertWaybillRow(pool, scopeTenantId, { waybillNo });
    return row.waybillNo;
  }

  function url(waybillNo: string, suffix = ""): string {
    return `/api/v1/waybills/${waybillNo}/stops${suffix}`;
  }

  it("creates a single stop and appends a batch after the highest sequence", async () => {
    const waybillNo = await insertWaybill();

    const first = await app.inject({
      method: "POST",
      url: url(waybillNo),
      payload: { city: "Ningbo", address: "12 Port Road", plannedAt: "2026-12-11T08:00:00+08:00" },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      waybillNo,
      sequence: 0,
      city: "Ningbo",
      address: "12 Port Road",
      plannedAt: "2026-12-11T00:00:00.000Z",
      status: "PLANNED",
    });

    const batch = await app.inject({
      method: "POST",
      url: url(waybillNo),
      payload: { stops: [{ city: "Wenzhou" }, { city: "Fuzhou", sequence: 9 }] },
    });
    expect(batch.statusCode).toBe(201);
    expect(batch.json().items.map((item: { city: string; sequence: number }) => [item.city, item.sequence])).toEqual([
      ["Wenzhou", 1],
      ["Fuzhou", 9],
    ]);

    const listed = await app.inject({ method: "GET", url: url(waybillNo) });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items.map((item: { sequence: number }) => item.sequence)).toEqual([0, 1, 9]);
  });

  it("rejects invalid stops and duplicate sequences", async () => {
    const waybillNo = await insertWaybill();

    for (const payload of [
      { city: "Ningbo", sequence: -1 },
      { city: "   " },
      { city: "Ningbo", plannedAt: "2026-12-11T08:00:00" },
    ]) {
      const response = await app.inject({ method: "POST", url: url(waybillNo), payload });
      expect(response.statusCode).toBe(400);
    }

    await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Ningbo", sequence: 2 } });
    const duplicate = await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Wenzhou", sequence: 2 } });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe("CONFLICT");
  });

  it("moves a stop PLANNED -> ARRIVED -> DEPARTED only", async () => {
    const waybillNo = await insertWaybill();
    const created = await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Ningbo" } });
    const stopId = created.json().id as string;

    const arrived = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${stopId}/status`),
      payload: { status: "ARRIVED" },
    });
    expect(arrived.statusCode).toBe(200);
    expect(arrived.json()).toMatchObject({ status: "ARRIVED" });

    const departed = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${stopId}/status`),
      payload: { status: "DEPARTED" },
    });
    expect(departed.statusCode).toBe(200);

    const again = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${stopId}/status`),
      payload: { status: "ARRIVED" },
    });
    expect(again.statusCode).toBe(422);
    expect(again.json().error.code).toBe("UNPROCESSABLE");
  });

  it("rejects skipping ARRIVED and unknown status values", async () => {
    const waybillNo = await insertWaybill();
    const created = await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Ningbo" } });
    const stopId = created.json().id as string;

    const skip = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${stopId}/status`),
      payload: { status: "DEPARTED" },
    });
    expect(skip.statusCode).toBe(422);

    const invalid = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${stopId}/status`),
      payload: { status: "DELIVERED" },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("returns 404 for unknown ways, stops and malformed ids", async () => {
    const waybillNo = await insertWaybill();
    const unknownId = randomUUID();

    expect((await app.inject({ method: "GET", url: url("WB-MISSING") })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: "POST", url: url("WB-MISSING"), payload: { city: "Ningbo" } })).statusCode,
    ).toBe(404);

    const missing = await app.inject({
      method: "PATCH",
      url: url(waybillNo, `/${unknownId}/status`),
      payload: { status: "ARRIVED" },
    });
    expect(missing.statusCode).toBe(404);

    const malformed = await app.inject({
      method: "DELETE",
      url: url(waybillNo, "/not-a-uuid"),
    });
    expect(malformed.statusCode).toBe(404);
  });

  it("deletes a stop once", async () => {
    const waybillNo = await insertWaybill();
    const created = await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Ningbo" } });
    const stopId = created.json().id as string;

    expect((await app.inject({ method: "DELETE", url: url(waybillNo, `/${stopId}`) })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: url(waybillNo, `/${stopId}`) })).statusCode).toBe(404);
  });

  it("does not expose or delete stops of another tenant", async () => {
    const otherTenantId = randomUUID();
    const otherWaybillNo = await insertWaybill(otherTenantId, `WB-OTHER-ST-${randomUUID().slice(0, 8)}`);
    const stopId = randomUUID();
    await pool.query(
      `insert into transport.waybill_stop (id, tenant_id, waybill_no, sequence, city)
       values ($1, $2, $3, 0, 'Ningbo')`,
      [stopId, otherTenantId, otherWaybillNo],
    );

    expect((await app.inject({ method: "GET", url: url(otherWaybillNo) })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: url(otherWaybillNo, `/${stopId}`) })).statusCode).toBe(404);

    const { rows } = await pool.query(
      `select count(*)::int as total from transport.waybill_stop where tenant_id = $1`,
      [otherTenantId],
    );
    expect(rows[0].total).toBe(1);
  });

  it("requires transport:read and transport:write", async () => {
    const waybillNo = await insertWaybill();

    permissions = [];
    expect((await app.inject({ method: "POST", url: url(waybillNo), payload: { city: "Ningbo" } })).statusCode).toBe(403);

    permissions = ["transport:write"];
    expect((await app.inject({ method: "GET", url: url(waybillNo) })).statusCode).toBe(403);
  });
});
