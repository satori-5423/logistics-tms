import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  FilePort,
  ModuleContext,
  Permission,
  Principal,
  StoredFile,
  TransportPort,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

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

  let pool: pg.Pool;
  let app: FastifyInstance;
  let files: Map<string, { tenantId: string; file: StoredFile }>;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    permissions = ["transport:read", "transport:write"];
    files = new Map();

    const transportPort = {
      getByWaybillNo: async (scopeTenantId: string, waybillNo: string) => {
        const { rows } = await pool.query(
          `select id from transport.waybill where tenant_id = $1 and waybill_no = $2`,
          [scopeTenantId, waybillNo],
        );
        return rows[0] ? { waybillNo } : null;
      },
    } as unknown as TransportPort;
    const filePort: FilePort = {
      save: async () => {
        throw new Error("customs documents must not save files");
      },
      get: async (scopeTenantId, fileId) => {
        const entry = files.get(fileId);
        return entry && entry.tenantId === scopeTenantId ? entry.file : null;
      },
    };

    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = { ...principal, permissions };
    });
    app.setErrorHandler((rawError, _request, reply) => {
      if (rawError instanceof AppError) {
        reply.status(rawError.status).send({
          error: { code: rawError.code, message: rawError.message, details: rawError.details },
        });
        return;
      }
      const status = (rawError as { statusCode?: number }).statusCode ?? 500;
      reply.status(status).send({ error: { code: "INTERNAL", message: (rawError as Error).message } });
    });
    registerTransportRoutes(app, {
      db: pool,
      events: { publish: async () => undefined },
      ports: {
        transport: transportPort,
        tracking: { appendEvent: async () => ({}), listEvents: async () => [] },
        mdm: {},
        files: filePort,
        audit: { record: async () => undefined },
      },
    } as unknown as ModuleContext);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from transport.customs_document where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(scopeTenantId = tenantId, waybillNo = `WB-CD-${randomUUID().slice(0, 10)}`): Promise<string> {
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery,
          selection_strategy, selection_reason)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', 'Shanghai', 'Ningbo', null, 'CALLER', 'test')`,
      [randomUUID(), scopeTenantId, waybillNo, randomUUID(), randomUUID(), randomUUID(), "Carrier"],
    );
    return waybillNo;
  }

  function registerFile(scopeTenantId = tenantId): string {
    const fileId = randomUUID();
    files.set(fileId, {
      tenantId: scopeTenantId,
      file: {
        meta: {
          id: fileId,
          filename: "declaration.pdf",
          contentType: "application/pdf",
          sizeBytes: 42,
          createdAt: new Date().toISOString(),
        },
        data: new Uint8Array([1, 2, 3]),
      },
    });
    return fileId;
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
