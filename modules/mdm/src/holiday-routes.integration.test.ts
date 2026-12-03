import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId } = env;

describe.skipIf(!env.databaseReady)("mdm holiday routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedHoliday(
    o: { tenant?: string; region?: string; date?: string; name?: string } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "holiday", {
      id, tenant_id: o.tenant ?? tenantId, region: o.region ?? "CN",
      date: o.date ?? "2026-10-01", name: o.name ?? "National Day",
    });
    return id;
  }

  it("creates a holiday and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "National Day" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      region: "CN",
      date: "2026-10-01",
      name: "National Day",
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "holiday.create",
      entity: "holiday",
      entityId: response.json().id,
    });
  });

  it("lists holidays by region and date range", async () => {
    const first = await seedHoliday({ region: "CN", date: "2026-01-01", name: "New Year" });
    const second = await seedHoliday({ region: "CN", date: "2026-10-01" });
    await seedHoliday({ region: "JP", date: "2026-01-01", name: "New Year JP" });
    await seedHoliday({ region: "CN", date: "2025-10-01", name: "Old" });

    const inRange = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/holidays?region=CN&from=2026-01-01&to=2026-12-31",
    });
    expect(inRange.statusCode).toBe(200);
    expect(inRange.json().items.map((item: { id: string }) => item.id)).toEqual([first, second]);

    const jp = await app.inject({ method: "GET", url: "/api/v1/mdm/holidays?region=JP" });
    expect(jp.statusCode).toBe(200);
    expect(jp.json().items).toHaveLength(1);

    const inverted = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/holidays?from=2026-12-31&to=2026-01-01",
    });
    expect(inverted.statusCode).toBe(400);
  });

  it("updates and deletes a holiday", async () => {
    const holidayId = await seedHoliday();

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${holidayId}`,
      payload: { name: "National Day Holiday", date: "2026-10-02" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ id: holidayId, name: "National Day Holiday", date: "2026-10-02" });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${holidayId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(`select count(*)::int as total from mdm.holiday where id = $1`, [
      holidayId,
    ]);
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual(["holiday.update", "holiday.delete"]);
  });

  it("rejects invalid holiday requests", async () => {
    const existing = await seedHoliday();

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "Duplicate" },
    });
    expect(duplicate.statusCode).toBe(409);

    const badDate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-13-01", name: "Bad" },
    });
    expect(badDate.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${randomUUID()}`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/holidays/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("isolates holidays by tenant", async () => {
    const other = await seedHoliday({
      tenant: otherTenantId,
      region: "CN",
      date: "2026-10-01",
      name: "Other tenant",
    });

    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/holidays" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(other);

    const createSame = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "Our tenant" },
    });
    expect(createSame.statusCode).toBe(201);

    const patchOther = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${other}`,
      payload: { name: "Nope" },
    });
    expect(patchOther.statusCode).toBe(404);

    const deleteOther = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${other}`,
    });
    expect(deleteOther.statusCode).toBe(404);
  });
});
