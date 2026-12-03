import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, actorId } = env;

describe.skipIf(!env.databaseReady)("mdm driver routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedDriver(
    o: { code?: string; name?: string; phone?: string | null; licenseNo?: string; licenseExpiresOn?: string; active?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "driver", {
      id, tenant_id: tenantId, code: o.code ?? `DRV-${id.slice(0, 8)}`,
      name: o.name ?? "Li Wei", phone: o.phone ?? null,
      license_no: o.licenseNo ?? `DL-${id.slice(0, 8)}`,
      license_expires_on: o.licenseExpiresOn ?? "2026-12-31", active: o.active ?? true,
    });
    return id;
  }

  it("creates a driver and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-001",
        name: "Li Wei",
        phone: "13800000000",
        licenseNo: "DL-123456",
        licenseExpiresOn: "2026-12-31",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      code: "DRV-001",
      name: "Li Wei",
      phone: "13800000000",
      licenseNo: "DL-123456",
      licenseExpiresOn: "2026-12-31",
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "driver.create",
      entity: "driver",
      entityId: response.json().id,
    });
  });

  it("lists drivers with active and expiring filters", async () => {
    const expiring = await seedDriver({
      code: "DRV-EXP",
      licenseExpiresOn: "2026-02-01",
    });
    await seedDriver({ code: "DRV-LATER", licenseExpiresOn: "2027-01-01" });
    const archived = await seedDriver({
      code: "DRV-ARCH",
      licenseExpiresOn: "2026-01-15",
      active: false,
    });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/drivers" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const expiringSoon = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/drivers?active=true&expiringBefore=2026-03-01",
    });
    expect(expiringSoon.statusCode).toBe(200);
    expect(expiringSoon.json().items).toHaveLength(1);
    expect(expiringSoon.json().items[0]).toMatchObject({ id: expiring });

    const archivedOnly = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/drivers?active=false",
    });
    expect(archivedOnly.statusCode).toBe(200);
    expect(archivedOnly.json().items[0]).toMatchObject({ id: archived });
  });

  it("updates and archives a driver", async () => {
    const driverId = await seedDriver({ code: "DRV-001" });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${driverId}`,
      payload: {
        name: "Li Wei updated",
        phone: "13900000000",
        licenseExpiresOn: "2027-06-30",
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: driverId,
      code: "DRV-001",
      name: "Li Wei updated",
      phone: "13900000000",
      licenseExpiresOn: "2027-06-30",
    });

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${driverId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.driver where id = $1`, [driverId]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "driver.update",
      "driver.archive",
    ]);
  });

  it("rejects invalid driver requests", async () => {
    const existing = await seedDriver({ code: "DRV-001" });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-001",
        name: "Another driver",
        licenseNo: "DL-2",
        licenseExpiresOn: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const badDate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-BAD",
        name: "Bad date",
        licenseNo: "DL-3",
        licenseExpiresOn: "2026-13-01",
      },
    });
    expect(badDate.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${randomUUID()}/archive`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/drivers/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });
});
