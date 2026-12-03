import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId, seedCarrier } = env;

describe.skipIf(!env.databaseReady)("mdm carrier contract routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedCarrierContract(
    carrierId: string,
    o: { tenant?: string; contractNo?: string; validFrom?: string; validTo?: string; notes?: string | null; archivedAt?: Date | null } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "carrier_contract", {
      id, tenant_id: o.tenant ?? tenantId, carrier_id: carrierId,
      contract_no: o.contractNo ?? `CT-${id.slice(0, 8)}`,
      valid_from: o.validFrom ?? "2026-01-01", valid_to: o.validTo ?? "2026-12-31",
      notes: o.notes ?? null, archived_at: o.archivedAt ?? null,
    });
    return id;
  }

  it("creates a carrier contract and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "annual contract",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      contractNo: "CT-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "annual contract",
      archivedAt: null,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_contract.create",
      entity: "carrier_contract",
      entityId: response.json().id,
    });
  });

  it("lists carrier contracts with carrier and active filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const active = await seedCarrierContract(carrierA, { contractNo: "CT-A1" });
    const archived = await seedCarrierContract(carrierA, {
      contractNo: "CT-A2",
      archivedAt: new Date(),
    });
    await seedCarrierContract(carrierB, { contractNo: "CT-B1" });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/carrier-contracts" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-contracts?carrierId=${carrierA}`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=true",
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items).toHaveLength(2);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toContain(active);

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=false",
    });
    expect(onlyArchived.statusCode).toBe(200);
    expect(onlyArchived.json().items).toHaveLength(1);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("archives a carrier contract without deleting it", async () => {
    const carrierId = await seedCarrier();
    const contractId = await seedCarrierContract(carrierId);

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${contractId}/archive`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select archived_at from mdm.carrier_contract where id = $1`,
      [contractId],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]["archived_at"]).not.toBeNull();
    expect(auditRecords.map((record) => record.action)).toEqual(["carrier_contract.archive"]);

    const archived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=false",
    });
    expect(archived.json().items[0]).toMatchObject({ id: contractId });
  });

  it("rejects invalid carrier contract requests", async () => {
    const carrierId = await seedCarrier();
    await seedCarrierContract(carrierId, { contractNo: "CT-DUP" });

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId: randomUUID(),
        contractNo: "CT-UNKNOWN",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-BAD-DATES",
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-DUP",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: "CONFLICT" } });

    const unknownArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${randomUUID()}/archive`,
    });
    expect(unknownArchive.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-contracts/not-a-uuid/archive",
    });
    expect(badId.statusCode).toBe(400);
  });

  it("isolates carrier contracts by tenant", async () => {
    const otherCarrier = await seedCarrier(otherTenantId);
    const otherContract = await seedCarrierContract(otherCarrier, {
      tenant: otherTenantId,
      contractNo: "CT-SHARED",
    });
    const carrierId = await seedCarrier();

    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/carrier-contracts" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(otherContract);

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-SHARED",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(create.statusCode).toBe(201);

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${otherContract}/archive`,
    });
    expect(archive.statusCode).toBe(404);

    const other = await pool.query(
      `select archived_at from mdm.carrier_contract where id = $1`,
      [otherContract],
    );
    expect(other.rows[0]["archived_at"]).toBeNull();
  });
});
