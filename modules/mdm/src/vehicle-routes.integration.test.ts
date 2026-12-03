import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, actorId } = env;

describe.skipIf(!env.databaseReady)("mdm vehicle type routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedVehicleType(
    o: { code?: string; name?: string; maxWeightKg?: number; maxVolumeM3?: number; active?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "vehicle_type", {
      id, tenant_id: tenantId, code: o.code ?? `VT-${id.slice(0, 8)}`,
      name: o.name ?? "Van", max_weight_kg: o.maxWeightKg ?? 1500,
      max_volume_m3: o.maxVolumeM3 ?? 8.5, active: o.active ?? true,
    });
    return id;
  }

  it("creates a vehicle type and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: {
        code: "VAN",
        name: "Van",
        maxWeightKg: 1500,
        maxVolumeM3: 8.5,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      code: "VAN",
      name: "Van",
      maxWeightKg: 1500,
      maxVolumeM3: 8.5,
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "vehicle_type.create",
      entity: "vehicle_type",
      entityId: response.json().id,
    });
  });

  it("lists vehicle types with the active filter", async () => {
    const active = await seedVehicleType({ code: "VAN" });
    const archived = await seedVehicleType({ code: "TRUCK", active: false });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/vehicle-types" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/vehicle-types?active=true",
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items).toHaveLength(1);
    expect(onlyActive.json().items[0]).toMatchObject({ id: active });

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/vehicle-types?active=false",
    });
    expect(onlyArchived.statusCode).toBe(200);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("updates and archives a vehicle type", async () => {
    const vehicleTypeId = await seedVehicleType({ code: "VAN" });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${vehicleTypeId}`,
      payload: { name: "Box truck", maxWeightKg: 3000, maxVolumeM3: 20 },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: vehicleTypeId,
      code: "VAN",
      name: "Box truck",
      maxWeightKg: 3000,
      maxVolumeM3: 20,
    });

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${vehicleTypeId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.vehicle_type where id = $1`, [
      vehicleTypeId,
    ]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "vehicle_type.update",
      "vehicle_type.archive",
    ]);
  });

  it("rejects invalid vehicle type requests", async () => {
    const existing = await seedVehicleType({ code: "VAN" });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: { code: "VAN", name: "Another van", maxWeightKg: 1000, maxVolumeM3: 5 },
    });
    expect(duplicate.statusCode).toBe(409);

    const zeroWeight = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: { code: "ZERO", name: "Zero", maxWeightKg: 0, maxVolumeM3: 5 },
    });
    expect(zeroWeight.statusCode).toBe(400);

    const negativeVolume = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${existing}`,
      payload: { maxVolumeM3: -1 },
    });
    expect(negativeVolume.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${randomUUID()}/archive`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/vehicle-types/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });
});
