import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, actorId, seedCarrier } = env;

describe.skipIf(!env.databaseReady)("mdm carrier routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedCarrierRate(
    carrierId: string,
    o: { originCity?: string; destinationCity?: string; serviceLevel?: string; transitDays?: number; amount?: number; validFrom?: string | null; validTo?: string | null; active?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "carrier_rate", {
      id, tenant_id: tenantId, carrier_id: carrierId,
      origin_city: o.originCity ?? "Shanghai", destination_city: o.destinationCity ?? "Beijing",
      service_level: o.serviceLevel ?? "STANDARD", transit_days: o.transitDays ?? 3,
      amount: o.amount ?? 10000, currency: "CNY",
      valid_from: o.validFrom === undefined ? "2026-01-01" : o.validFrom,
      valid_to: o.validTo === undefined ? "2026-12-31" : o.validTo,
      active: o.active ?? true,
    });
    return id;
  }

  async function seedCarrierQualification(
    carrierId: string,
    o: { type?: "LICENSE" | "INSURANCE" | "CERTIFICATE"; referenceNo?: string; validFrom?: string; validTo?: string; notes?: string | null; archivedAt?: Date | null } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "carrier_qualification", {
      id, tenant_id: tenantId, carrier_id: carrierId, type: o.type ?? "LICENSE",
      reference_no: o.referenceNo ?? `REF-${id.slice(0, 8)}`,
      valid_from: o.validFrom ?? "2026-01-01", valid_to: o.validTo ?? "2026-12-31",
      notes: o.notes ?? null, archived_at: o.archivedAt ?? null,
    });
    return id;
  }

  async function seedServiceArea(
    carrierId: string,
    o: { city?: string; region?: string; radiusKm?: number; active?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "service_area", {
      id, tenant_id: tenantId, carrier_id: carrierId, city: o.city ?? "Shanghai",
      region: o.region ?? "Pudong", radius_km: o.radiusKm ?? 15, active: o.active ?? true,
    });
    return id;
  }

  it("creates a carrier rate and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        serviceLevel: "EXPRESS",
        transitDays: 2,
        amount: { amount: 15000, currency: "CNY" },
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      originCity: "Shanghai",
      destinationCity: "Beijing",
      serviceLevel: "EXPRESS",
      transitDays: 2,
      amount: { amount: 15000, currency: "CNY" },
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_rate.create",
      entity: "carrier_rate",
      entityId: response.json().id,
    });
  });

  it("lists carrier rates with lane, carrier, active and validity filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const standard = await seedCarrierRate(carrierA);
    const express = await seedCarrierRate(carrierA, {
      serviceLevel: "EXPRESS",
      amount: 20000,
      active: false,
    });
    await seedCarrierRate(carrierB, {
      destinationCity: "Guangzhou",
      validFrom: "2025-01-01",
      validTo: "2025-12-31",
    });

    const lane = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-rates?originCity=shanghai&destinationCity=Beijing&active=true&validFrom=2026-06-01&validTo=2026-06-30",
    });
    expect(lane.statusCode).toBe(200);
    expect(lane.json()).toMatchObject({ page: 1, pageSize: 20, total: 1 });
    expect(lane.json().items).toHaveLength(1);
    expect(lane.json().items[0]).toMatchObject({ id: standard, carrierId: carrierA });

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-rates?carrierId=${carrierA}&serviceLevel=EXPRESS`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json()).toMatchObject({ total: 1 });
    expect(byCarrier.json().items[0]).toMatchObject({ id: express, active: false });

    const paged = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-rates?page=1&pageSize=1",
    });
    expect(paged.statusCode).toBe(200);
    expect(paged.json()).toMatchObject({ page: 1, pageSize: 1, total: 3 });
    expect(paged.json().items).toHaveLength(1);

    const secondPage = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-rates?page=2&pageSize=2",
    });
    expect(secondPage.statusCode).toBe(200);
    expect(secondPage.json()).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(secondPage.json().items).toHaveLength(1);

    for (const query of ["pageSize=0", "pageSize=201", "pageSize=1.5", "page=0"]) {
      const invalid = await app.inject({
        method: "GET",
        url: `/api/v1/mdm/carrier-rates?${query}`,
      });
      expect(invalid.statusCode).toBe(400);
    }
  });

  it("updates and archives a carrier rate", async () => {
    const carrierId = await seedCarrier();
    const rateId = await seedCarrierRate(carrierId);

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${rateId}`,
      payload: {
        serviceLevel: "EXPRESS",
        transitDays: 2,
        amount: { amount: 16000, currency: "CNY" },
        validTo: "2026-11-30",
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: rateId,
      serviceLevel: "EXPRESS",
      transitDays: 2,
      amount: { amount: 16000, currency: "CNY" },
      validTo: "2026-11-30",
    });

    const archive = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carrier-rates/${rateId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.carrier_rate where id = $1`, [rateId]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "carrier_rate.update",
      "carrier_rate.archive",
    ]);
  });

  it("rejects invalid carrier rate requests", async () => {
    const carrierId = await seedCarrier();
    const rateId = await seedCarrierRate(carrierId);

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId: randomUUID(),
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${rateId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownRate = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${randomUUID()}`,
      payload: { transitDays: 4 },
    });
    expect(unknownRate.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-rates/not-a-uuid",
      payload: { transitDays: 4 },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("rejects rates for archived carriers", async () => {
    const carrierId = await seedCarrier();
    await pool.query(`update mdm.carrier set active = false where id = $1`, [carrierId]);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
      },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: { code: "UNPROCESSABLE" } });
  });

  it("creates a carrier qualification and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "INSURANCE",
        referenceNo: "POL-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "cargo insurance",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      type: "INSURANCE",
      referenceNo: "POL-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "cargo insurance",
      archivedAt: null,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_qualification.create",
      entity: "carrier_qualification",
      entityId: response.json().id,
    });
  });

  it("lists carrier qualifications with carrier and active filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const active = await seedCarrierQualification(carrierA, { type: "LICENSE" });
    const archived = await seedCarrierQualification(carrierA, {
      type: "INSURANCE",
      archivedAt: new Date(),
    });
    await seedCarrierQualification(carrierB, { type: "CERTIFICATE" });

    const all = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications",
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-qualifications?carrierId=${carrierA}`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications?active=true",
    });
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toContain(active);

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications?active=false",
    });
    expect(onlyArchived.json().items).toHaveLength(1);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("archives a carrier qualification without deleting it", async () => {
    const carrierId = await seedCarrier();
    const qualificationId = await seedCarrierQualification(carrierId);

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-qualifications/${qualificationId}/archive`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select archived_at from mdm.carrier_qualification where id = $1`,
      [qualificationId],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]["archived_at"]).not.toBeNull();
    expect(auditRecords.map((record) => record.action)).toEqual([
      "carrier_qualification.archive",
    ]);
  });

  it("rejects invalid carrier qualification requests", async () => {
    const carrierId = await seedCarrier();
    await seedCarrierQualification(carrierId, {
      type: "LICENSE",
      referenceNo: "REF-DUP",
    });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "LICENSE",
        referenceNo: "REF-DUP",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId: randomUUID(),
        type: "LICENSE",
        referenceNo: "REF-2",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "LICENSE",
        referenceNo: "REF-3",
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const unknownArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-qualifications/${randomUUID()}/archive`,
    });
    expect(unknownArchive.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-qualifications/not-a-uuid/archive",
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates a service area and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Shanghai", region: "Pudong", radiusKm: 15.5 },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      city: "Shanghai",
      region: "Pudong",
      radiusKm: 15.5,
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "service_area.create",
      entity: "service_area",
      entityId: response.json().id,
    });
  });

  it("lists, updates and deletes service areas", async () => {
    const carrierId = await seedCarrier();
    const areaId = await seedServiceArea(carrierId, { city: "Shanghai", region: "Pudong" });
    const archived = await seedServiceArea(carrierId, {
      city: "Suzhou",
      region: "Industrial Park",
      active: false,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas?active=true`,
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toEqual([areaId]);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).not.toContain(archived);

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
      payload: { region: "Hongqiao", radiusKm: 25, active: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: areaId,
      region: "Hongqiao",
      radiusKm: 25,
      active: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(`select count(*)::int as total from mdm.service_area where id = $1`, [
      areaId,
    ]);
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "service_area.update",
      "service_area.delete",
    ]);
  });

  it("rejects invalid service area requests", async () => {
    const carrierId = await seedCarrier();
    const areaId = await seedServiceArea(carrierId);

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Shanghai", region: "Pudong", radiusKm: 10 },
    });
    expect(duplicate.statusCode).toBe(409);

    const zeroRadius = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Beijing", region: "Chaoyang", radiusKm: 0 },
    });
    expect(zeroRadius.statusCode).toBe(400);

    const unknownCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${randomUUID()}/service-areas`,
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownArea = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${randomUUID()}`,
      payload: { radiusKm: 5 },
    });
    expect(unknownArea.statusCode).toBe(404);

    const badAreaId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/not-a-uuid`,
    });
    expect(badAreaId.statusCode).toBe(400);
  });
});
