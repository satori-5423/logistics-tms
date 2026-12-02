import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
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

describeWithDb("waybill customs documents", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read", "transport:write"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "customs-test",
    roles: ["staff"],
    permissions: [],
  };

  let pool: Pool;
  let app: FastifyInstance;
  let fileStore: TestFileStore;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);
  });

  beforeEach(async () => {
    permissions = ["transport:read", "transport:write"];
    fileStore = createTestFileStore();

    app = await createTransportTestApp({
      pool,
      getPrincipal: () => ({ ...principal, permissions }),
      ports: { transport: createWaybillLookup(pool), files: fileStore.port },
    });
  });

  afterEach(async () => {
    await app.close();
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(scopeTenantId = tenantId, waybillNo = `WB-CD-${randomUUID().slice(0, 10)}`): Promise<string> {
    const row = await insertWaybillRow(pool, scopeTenantId, { waybillNo });
    return row.waybillNo;
  }

  function registerFile(scopeTenantId = tenantId): string {
    return registerTestFile(fileStore, scopeTenantId, {
      filename: "declaration.pdf",
      contentType: "application/pdf",
      sizeBytes: 42,
    });
  }

  function documentsUrl(waybillNo: string, suffix = ""): string {
    return `/api/v1/transport/waybills/${waybillNo}/customs-documents${suffix}`;
  }

  it("attaches documents and lists them newest first", async () => {
    const waybillNo = await insertWaybill();
    const firstFile = registerFile();
    const secondFile = registerFile();

    const first = await app.inject({
      method: "POST",
      url: documentsUrl(waybillNo),
      payload: { fileId: firstFile, kind: "EXPORT_DECLARATION", referenceNo: "  EXP-2026-1  " },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      waybillNo,
      kind: "EXPORT_DECLARATION",
      fileId: firstFile,
      referenceNo: "EXP-2026-1",
    });

    const second = await app.inject({
      method: "POST",
      url: documentsUrl(waybillNo),
      payload: { fileId: secondFile, kind: "PACKING_LIST" },
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().referenceNo).toBeNull();

    const listed = await app.inject({ method: "GET", url: documentsUrl(waybillNo) });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items.map((item: { fileId: string }) => item.fileId)).toEqual([secondFile, firstFile]);
  });

  it("rejects attaching the same file twice", async () => {
    const waybillNo = await insertWaybill();
    const fileId = registerFile();
    const payload = { fileId, kind: "OTHER" };

    expect((await app.inject({ method: "POST", url: documentsUrl(waybillNo), payload })).statusCode).toBe(201);
    const duplicate = await app.inject({ method: "POST", url: documentsUrl(waybillNo), payload });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe("CONFLICT");
  });

  it("rejects unknown files, foreign tenant files and unknown waybills", async () => {
    const waybillNo = await insertWaybill();

    const unknownFile = await app.inject({
      method: "POST",
      url: documentsUrl(waybillNo),
      payload: { fileId: randomUUID(), kind: "OTHER" },
    });
    expect(unknownFile.statusCode).toBe(404);

    const foreignFile = registerFile(randomUUID());
    const foreign = await app.inject({
      method: "POST",
      url: documentsUrl(waybillNo),
      payload: { fileId: foreignFile, kind: "OTHER" },
    });
    expect(foreign.statusCode).toBe(404);

    expect((await app.inject({ method: "GET", url: documentsUrl("WB-MISSING") })).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: documentsUrl("WB-MISSING"),
          payload: { fileId: registerFile(), kind: "OTHER" },
        })
      ).statusCode,
    ).toBe(404);
  });

  it("validates the kind and file id", async () => {
    const waybillNo = await insertWaybill();
    const fileId = registerFile();

    expect(
      (
        await app.inject({
          method: "POST",
          url: documentsUrl(waybillNo),
          payload: { fileId, kind: "INVOICE" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: documentsUrl(waybillNo),
          payload: { fileId: "nope", kind: "OTHER" },
        })
      ).statusCode,
    ).toBe(400);
  });

  it("deletes a document once", async () => {
    const waybillNo = await insertWaybill();
    const created = await app.inject({
      method: "POST",
      url: documentsUrl(waybillNo),
      payload: { fileId: registerFile(), kind: "CERTIFICATE" },
    });
    const id = created.json().id as string;

    expect((await app.inject({ method: "DELETE", url: documentsUrl(waybillNo, `/${id}`) })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: documentsUrl(waybillNo, `/${id}`) })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: "DELETE", url: documentsUrl(waybillNo, "/not-a-uuid") })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: "GET", url: documentsUrl(waybillNo) })).json().items).toEqual([]);
  });

  it("does not leak or delete documents of another tenant", async () => {
    const waybillNo = `WB-SHARED-CD-${randomUUID().slice(0, 8)}`;
    await insertWaybill(tenantId, waybillNo);
    const otherTenantId = randomUUID();
    await insertWaybill(otherTenantId, waybillNo);

    const otherDocumentId = randomUUID();
    await pool.query(
      `insert into transport.customs_document (id, tenant_id, waybill_no, kind, file_id)
       values ($1, $2, $3, 'OTHER', $4)`,
      [otherDocumentId, otherTenantId, waybillNo, randomUUID()],
    );

    const listed = await app.inject({ method: "GET", url: documentsUrl(waybillNo) });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items).toEqual([]);

    expect(
      (await app.inject({ method: "DELETE", url: documentsUrl(waybillNo, `/${otherDocumentId}`) })).statusCode,
    ).toBe(404);

    const { rows } = await pool.query(
      `select count(*)::int as total from transport.customs_document where tenant_id = $1`,
      [otherTenantId],
    );
    expect(rows[0].total).toBe(1);

    await pool.query(`delete from transport.customs_document where tenant_id = $1`, [otherTenantId]);
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("requires transport:read for listing and transport:write for mutations", async () => {
    const waybillNo = await insertWaybill();
    const fileId = registerFile();

    permissions = ["transport:write"];
    expect((await app.inject({ method: "GET", url: documentsUrl(waybillNo) })).statusCode).toBe(403);

    permissions = ["transport:read"];
    expect(
      (
        await app.inject({
          method: "POST",
          url: documentsUrl(waybillNo),
          payload: { fileId, kind: "OTHER" },
        })
      ).statusCode,
    ).toBe(403);
  });
});
