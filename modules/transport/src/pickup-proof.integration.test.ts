import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { AuditPort, Permission, Principal } from "@logistics/contracts";
import {
  createTestFileStore,
  createTestPool,
  createTransportTestApp,
  createWaybillLookup,
  deleteTransportTenantData,
  describeWithDb,
  insertWaybillRow,
  prepareTransportDatabase,
  registerTestFile,
} from "./test-support.ts";
import type { TestFileStore } from "./test-support.ts";

type AuditRecord = Parameters<AuditPort["record"]>[0];

describeWithDb("waybill pickup credential", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read", "transport:write"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "pickup-test",
    roles: ["staff"],
    permissions: [],
  };

  let pool: Pool;
  let app: FastifyInstance;
  let fileStore: TestFileStore;
  let audits: AuditRecord[];

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);
  });

  beforeEach(async () => {
    permissions = ["transport:read", "transport:write"];
    fileStore = createTestFileStore();
    audits = [];
    const auditPort: AuditPort = {
      record: async (input) => {
        audits.push(input);
      },
    };

    app = await createTransportTestApp({
      pool,
      getPrincipal: () => ({ ...principal, permissions }),
      ports: { transport: createWaybillLookup(pool), files: fileStore.port, audit: auditPort },
    });
  });

  afterEach(async () => {
    await app.close();
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(scopeTenantId = tenantId, waybillNo = `WB-PICK-${randomUUID().slice(0, 10)}`): Promise<string> {
    const row = await insertWaybillRow(pool, scopeTenantId, { waybillNo });
    return row.waybillNo;
  }

  function codeUrl(waybillNo: string): string {
    return `/api/v1/transport/waybills/${waybillNo}/pickup-code`;
  }

  function proofUrl(waybillNo: string): string {
    return `/api/v1/transport/waybills/${waybillNo}/pickup-proof`;
  }

  async function issue(waybillNo: string): Promise<{ code: string; expiresAt: string }> {
    const response = await app.inject({ method: "POST", url: codeUrl(waybillNo) });
    expect(response.statusCode).toBe(201);
    return response.json();
  }

  function registerFile(scopeTenantId: string): string {
    return registerTestFile(fileStore, scopeTenantId, {
      filename: "pod.jpg",
      contentType: "image/jpeg",
      sizeBytes: 12,
    });
  }

  it("issues a six digit code with an expiry and records an audit entry", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);

    expect(issued.code).toMatch(/^\d{6}$/);
    expect(new Date(issued.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(audits.map((entry) => entry.action)).toContain("pickup_code.create");

    const missing = await app.inject({ method: "GET", url: proofUrl(waybillNo) });
    expect(missing.statusCode).toBe(404);
  });

  it("records a proof with the matching code and consumes the code", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);
    const photoFileId = registerFile(tenantId);

    const created = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code, photoFileId, receivedBy: "  Li Wei  " },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      waybillNo,
      code: issued.code,
      photoFileId,
      receivedBy: "Li Wei",
    });
    expect(created.json().capturedAt).toBeTruthy();

    const stored = await app.inject({ method: "GET", url: proofUrl(waybillNo) });
    expect(stored.statusCode).toBe(200);
    expect(stored.json()).toEqual(created.json());

    const actions = audits.map((entry) => entry.action);
    expect(actions).toContain("pickup_code.create");
    expect(actions).toContain("pickup_proof.record");
  });

  it("rejects a wrong code without consuming it", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);
    const wrong = issued.code === "000000" ? "000001" : "000000";

    const rejected = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: wrong },
    });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json().error.code).toBe("UNPROCESSABLE");

    // The issued code still works after the failed attempt.
    const accepted = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code },
    });
    expect(accepted.statusCode).toBe(201);
  });

  it("rejects an expired code", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);
    await pool.query(
      `update transport.pickup_code set expires_at = now() - interval '1 minute'
        where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );

    const response = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toContain("expired");
    expect((await app.inject({ method: "GET", url: proofUrl(waybillNo) })).statusCode).toBe(404);
  });

  it("rejects reusing a consumed code or recording a second proof", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);
    expect(
      (await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code: issued.code } })).statusCode,
    ).toBe(201);

    const again = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("CONFLICT");
  });

  it("invalidates the previous code when a new one is issued", async () => {
    const waybillNo = await insertWaybill();
    const first = await issue(waybillNo);
    const second = await issue(waybillNo);

    const stale = await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code: first.code } });
    if (first.code !== second.code) {
      expect(stale.statusCode).toBe(422);
    }

    const accepted = await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code: second.code } });
    expect(accepted.statusCode).toBe(201);
  });

  it("requires a six digit code and an existing photo file", async () => {
    const waybillNo = await insertWaybill();
    const issued = await issue(waybillNo);

    for (const code of ["12345", "12a456"]) {
      const invalid = await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code } });
      expect(invalid.statusCode).toBe(400);
    }

    const unknownFile = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code, photoFileId: randomUUID() },
    });
    expect(unknownFile.statusCode).toBe(404);

    const foreignFile = registerFile(randomUUID());
    const foreign = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: issued.code, photoFileId: foreignFile },
    });
    expect(foreign.statusCode).toBe(404);

    // A failed photo lookup must not consume the code.
    const accepted = await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code: issued.code } });
    expect(accepted.statusCode).toBe(201);
  });

  it("returns 422 when no active code exists", async () => {
    const waybillNo = await insertWaybill();
    const response = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: "123456" },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toContain("no active pickup code");
  });

  it("isolates tenants for codes and proofs", async () => {
    const waybillNo = `WB-SHARED-${randomUUID().slice(0, 8)}`;
    await insertWaybill(tenantId, waybillNo);
    const otherTenantId = randomUUID();
    await insertWaybill(otherTenantId, waybillNo);

    // Codes and a proof for the other tenant on the same waybill number.
    const otherCode = "777777";
    await pool.query(
      `insert into transport.pickup_code (id, tenant_id, waybill_no, code, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 minutes')`,
      [randomUUID(), otherTenantId, waybillNo, otherCode],
    );
    await pool.query(
      `insert into transport.pickup_proof
         (id, tenant_id, waybill_no, code, captured_at)
       values ($1, $2, $3, $4, now())`,
      [randomUUID(), otherTenantId, waybillNo, otherCode],
    );

    // The other tenant's proof is invisible and its code does not work here.
    expect((await app.inject({ method: "GET", url: proofUrl(waybillNo) })).statusCode).toBe(404);
    const rejected = await app.inject({
      method: "POST",
      url: proofUrl(waybillNo),
      payload: { code: otherCode },
    });
    expect(rejected.statusCode).toBe(422);

    await pool.query(`delete from transport.pickup_proof where tenant_id = $1`, [otherTenantId]);
    await pool.query(`delete from transport.pickup_code where tenant_id = $1`, [otherTenantId]);
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("returns 404 for an unknown waybill and enforces permissions", async () => {
    expect((await app.inject({ method: "GET", url: proofUrl("WB-MISSING") })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: codeUrl("WB-MISSING") })).statusCode).toBe(404);

    const waybillNo = await insertWaybill();
    permissions = ["transport:read"];
    expect((await app.inject({ method: "POST", url: codeUrl(waybillNo) })).statusCode).toBe(403);

    permissions = ["transport:read", "transport:write"];
    const issued = await issue(waybillNo);
    permissions = ["transport:write"];
    expect((await app.inject({ method: "GET", url: proofUrl(waybillNo) })).statusCode).toBe(403);
    // The write-only principal can still consume the code.
    expect(
      (await app.inject({ method: "POST", url: proofUrl(waybillNo), payload: { code: issued.code } })).statusCode,
    ).toBe(201);
  });
});
