import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId } = env;

async function seedDriver(
  overrides: {
    tenant?: string;
    code?: string;
    name?: string;
    phone?: string | null;
    licenseNo?: string;
    licenseExpiresOn?: string;
    active?: boolean;
  } = {},
): Promise<string> {
  const id = randomUUID();
  await insertMdmRow(pool, "driver", {
    id, tenant_id: overrides.tenant ?? tenantId, code: overrides.code ?? `DRV-${id.slice(0, 8)}`,
    name: overrides.name ?? "Li Wei", phone: overrides.phone ?? null,
    license_no: overrides.licenseNo ?? `DL-${id.slice(0, 8)}`,
    license_expires_on: overrides.licenseExpiresOn ?? "2026-12-31", active: overrides.active ?? true,
  });
  return id;
}

describe.skipIf(!env.databaseReady)("mdm driver schedule routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  it("creates and lists driver schedules with an audit entry", async () => {
    const driverId = await seedDriver();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId,
        startsAt: "2026-06-01T09:00:00.000Z",
        endsAt: "2026-06-01T10:00:00.000Z",
        note: "Morning",
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      driverId,
      startsAt: "2026-06-01T09:00:00.000Z",
      endsAt: "2026-06-01T10:00:00.000Z",
      note: "Morning",
      createdBy: actorId,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "driver_schedule.create",
      entity: "driver_schedule",
      entityId: response.json().id,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/driver-schedules?driverId=${driverId}&from=2026-06-01T09:30:00Z&to=2026-06-01T11:00:00Z`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: response.json().id, driverId });
  });

  it("rejects overlaps and allows touching boundaries and other drivers", async () => {
    const driverId = await seedDriver();
    const otherDriverId = await seedDriver();
    const create = (start: string, end: string, target = driverId) =>
      app.inject({
        method: "POST",
        url: "/api/v1/mdm/driver-schedules",
        payload: { driverId: target, startsAt: start, endsAt: end },
      });
    expect((await create("2026-06-01T09:00:00Z", "2026-06-01T10:00:00Z")).statusCode).toBe(201);
    expect((await create("2026-06-01T09:30:00Z", "2026-06-01T10:30:00Z")).statusCode).toBe(409);
    expect((await create("2026-06-01T10:00:00Z", "2026-06-01T11:00:00Z")).statusCode).toBe(201);
    expect((await create("2026-06-01T08:00:00Z", "2026-06-01T09:00:00Z")).statusCode).toBe(201);
    expect((await create("2026-06-01T09:00:00Z", "2026-06-01T10:00:00Z", otherDriverId)).statusCode).toBe(201);
  });

  it("validates drivers, payloads and query filters", async () => {
    const archivedDriver = await seedDriver({ active: false });
    const archived = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId: archivedDriver,
        startsAt: "2026-06-01T09:00:00Z",
        endsAt: "2026-06-01T10:00:00Z",
      },
    });
    expect(archived.statusCode).toBe(409);
    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId: randomUUID(),
        startsAt: "2026-06-01T09:00:00Z",
        endsAt: "2026-06-01T10:00:00Z",
      },
    });
    expect(unknown.statusCode).toBe(404);
    const driverId = await seedDriver();
    const equalTimes = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId,
        startsAt: "2026-06-01T09:00:00Z",
        endsAt: "2026-06-01T09:00:00Z",
      },
    });
    expect(equalTimes.statusCode).toBe(400);
    const badTime = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: { driverId, startsAt: "bad", endsAt: "2026-06-01T10:00:00Z" },
    });
    expect(badTime.statusCode).toBe(400);
    const longNote = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId,
        startsAt: "2026-06-01T09:00:00Z",
        endsAt: "2026-06-01T10:00:00Z",
        note: "x".repeat(201),
      },
    });
    expect(longNote.statusCode).toBe(400);
    const badQuery = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/driver-schedules?driverId=bad&from=bad`,
    });
    expect(badQuery.statusCode).toBe(400);
    const inverted = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/driver-schedules?from=2026-06-02T00:00:00Z&to=2026-06-01T00:00:00Z",
    });
    expect(inverted.statusCode).toBe(400);
  });

  it("updates and deletes a driver schedule with overlap revalidation", async () => {
    const driverId = await seedDriver();
    const create = (start: string, end: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/mdm/driver-schedules",
        payload: { driverId, startsAt: start, endsAt: end },
      });
    const first = await create("2026-06-01T09:00:00Z", "2026-06-01T10:00:00Z");
    await create("2026-06-01T11:00:00Z", "2026-06-01T12:00:00Z");
    const id = first.json().id as string;
    const overlap = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${id}`,
      payload: { startsAt: "2026-06-01T11:30:00Z", endsAt: "2026-06-01T12:30:00Z" },
    });
    expect(overlap.statusCode).toBe(409);
    const badWindow = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${id}`,
      payload: { startsAt: "2026-06-01T10:00:00Z" },
    });
    expect(badWindow.statusCode).toBe(400);
    const touching = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${id}`,
      payload: {
        startsAt: "2026-06-01T10:00:00Z",
        endsAt: "2026-06-01T11:00:00Z",
        note: "Updated",
      },
    });
    expect(touching.statusCode).toBe(200);
    expect(touching.json()).toMatchObject({
      id,
      startsAt: "2026-06-01T10:00:00.000Z",
      endsAt: "2026-06-01T11:00:00.000Z",
      note: "Updated",
    });
    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${randomUUID()}`,
      payload: { note: "x" },
    });
    expect(unknown.statusCode).toBe(404);
    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/driver-schedules/not-a-uuid",
      payload: { note: "x" },
    });
    expect(badId.statusCode).toBe(400);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/driver-schedules/${id}`,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ ok: true });
    const stored = await pool.query(`select count(*)::int as total from mdm.driver_schedule where id = $1`, [id]);
    expect(stored.rows[0]["total"]).toBe(0);
    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/driver-schedules/${id}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "driver_schedule.create",
      "driver_schedule.create",
      "driver_schedule.update",
      "driver_schedule.delete",
    ]);
  });

  it("enforces permissions and tenant isolation", async () => {
    const driverId = await seedDriver();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId,
        startsAt: "2026-06-01T09:00:00Z",
        endsAt: "2026-06-01T10:00:00Z",
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const readOnly = { "x-test-permissions": "mdm:read" };
    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/driver-schedules", headers: readOnly });
    expect(list.statusCode).toBe(200);
    const deniedCreate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      headers: readOnly,
      payload: {
        driverId,
        startsAt: "2026-06-02T09:00:00Z",
        endsAt: "2026-06-02T10:00:00Z",
      },
    });
    expect(deniedCreate.statusCode).toBe(403);
    const deniedUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${id}`,
      headers: readOnly,
      payload: { note: "x" },
    });
    expect(deniedUpdate.statusCode).toBe(403);
    const deniedDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/driver-schedules/${id}`,
      headers: readOnly,
    });
    expect(deniedDelete.statusCode).toBe(403);
    const allowedDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/driver-schedules/${id}`,
    });
    expect(allowedDelete.statusCode).toBe(200);

    const otherDriver = await seedDriver({ tenant: otherTenantId });
    const otherSchedule = randomUUID();
    await pool.query(
      `insert into mdm.driver_schedule
         (id, tenant_id, driver_id, starts_at, ends_at, created_by)
       values ($1, $2, $3, '2026-06-01T09:00:00Z', '2026-06-01T10:00:00Z', $4)`,
      [otherSchedule, otherTenantId, otherDriver, randomUUID()],
    );
    const listTenant = await app.inject({ method: "GET", url: "/api/v1/mdm/driver-schedules" });
    expect(listTenant.json().items.map((item: { id: string }) => item.id)).not.toContain(otherSchedule);
    const crossPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/driver-schedules/${otherSchedule}`,
      payload: { note: "x" },
    });
    expect(crossPatch.statusCode).toBe(404);
    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/driver-schedules/${otherSchedule}`,
    });
    expect(crossDelete.statusCode).toBe(404);
    const foreignDriver = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/driver-schedules",
      payload: {
        driverId: otherDriver,
        startsAt: "2026-06-02T09:00:00Z",
        endsAt: "2026-06-02T10:00:00Z",
      },
    });
    expect(foreignDriver.statusCode).toBe(404);
  });
});
