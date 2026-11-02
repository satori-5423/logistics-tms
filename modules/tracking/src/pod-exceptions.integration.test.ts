import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileObject, ModuleContext, Principal, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { TrackingService } from "./tracking-service.ts";
import { registerTrackingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

interface MultipartBody {
  payload: Buffer;
  headers: Record<string, string>;
}

function multipartBody(filename: string, contentType: string, data: string): MultipartBody {
  const boundary = "tracking-test-boundary";
  const payload = Buffer.from(
    [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      `Content-Type: ${contentType}`,
      "",
      data,
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  );
  return {
    payload,
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describeWithDb("tracking POD and exception workflow", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-POD-1";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybills: Map<string, Waybill>;
  let orderCustomers: Map<string, string>;
  let auditEntries: Array<Record<string, unknown>>;
  let saveFile: ReturnType<typeof vi.fn>;

  const waybillKey = (tenant: string, no: string): string => `${tenant}:${no}`;

  function seedWaybill(tenant: string, no: string): Waybill {
    const waybill: Waybill = {
      id: randomUUID(),
      tenantId: tenant,
      waybillNo: no,
      orderId: randomUUID(),
      customerId: randomUUID(),
      carrierId: randomUUID(),
      carrierName: "demo carrier",
      status: "OUT_FOR_DELIVERY",
      originCity: "Shanghai",
      destinationCity: "Osaka",
      estimatedDelivery: "2026-12-12",
      createdAt: new Date().toISOString(),
    };
    waybills.set(waybillKey(tenant, no), waybill);
    orderCustomers.set(waybill.orderId, waybill.customerId);
    return waybill;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    for (const tenant of [tenantId, otherTenantId]) {
      await pool.query(`delete from tracking.exception_action where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.exception where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.pod where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.pod_policy where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.event where tenant_id = $1`, [tenant]);
    }
  });

  beforeEach(async () => {
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "warehouse",
      roles: ["warehouse"],
      permissions: ["tracking:read", "tracking:write"],
    };
    waybills = new Map();
    orderCustomers = new Map();
    auditEntries = [];
    seedWaybill(tenantId, waybillNo);

    const storedFiles = new Map<string, { meta: FileObject; data: Uint8Array }>();
    saveFile = vi.fn(async (input: { filename: string; contentType: string; data: Uint8Array }) => {
      const meta = {
        id: randomUUID(),
        filename: input.filename,
        contentType: input.contentType,
        sizeBytes: input.data.byteLength,
        createdAt: new Date().toISOString(),
      } satisfies FileObject;
      storedFiles.set(meta.id, { meta, data: input.data });
      return meta;
    });

    const transport = {
      getByWaybillNo: async (tenant: string, no: string) => waybills.get(waybillKey(tenant, no)) ?? null,
      getByWaybillNoAnyTenant: async (no: string) =>
        [...waybills.values()].find((candidate) => candidate.waybillNo === no) ?? null,
      updateStatus: async (tenant: string, no: string, status: Waybill["status"]) => {
        const waybill = waybills.get(waybillKey(tenant, no));
        if (waybill) waybill.status = status;
      },
      createWaybill: async () => {
        throw new AppError("INTERNAL", "not used in tracking tests");
      },
    };

    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        transport,
        tracking: new TrackingService(pool, transport as never, { publish: async () => undefined }),
        orders: {
          getOrderCustomer: async (_tenant: string, orderId: string) => orderCustomers.get(orderId) ?? null,
          getShipmentMetrics: async () => null,
        },
        audit: {
          record: async (entry: Record<string, unknown>) => {
            auditEntries.push(entry);
          },
        },
        files: {
          save: saveFile,
          get: async (_tenant: string, fileId: string) => storedFiles.get(fileId) ?? null,
        },
      },
    } as unknown as ModuleContext;

    app = Fastify();
    await app.register(multipart, { limits: { fileSize: 1024 * 1024, files: 1 } });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
      if (rawError instanceof AppError) {
        reply.status(rawError.status).send({ error: { code: rawError.code, message: rawError.message } });
        return;
      }
      const error = rawError as Error & { statusCode?: number };
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });
    registerTrackingRoutes(app, ctx);
    await app.ready();
  });

  async function uploadPod(no = waybillNo, query = ""): Promise<ReturnType<FastifyInstance["inject"]>> {
    const body = multipartBody("pod.jpg", "image/jpeg", "fake-jpeg-bytes");
    return app.inject({
      method: "POST",
      url: `/api/v1/tracking/${no}/pods${query}`,
      headers: body.headers,
      payload: body.payload,
    });
  }

  async function appendEvent(no: string, status: string, note?: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo: no, status, ...(note ? { note } : {}) },
    });
  }

  it("stores the POD image through the files port and links the file id", async () => {
    const response = await uploadPod(waybillNo, "?note=left%20at%20door&receivedBy=Tanaka");
    expect(response.statusCode).toBe(201);
    const pod = response.json() as { fileId: string; kind: string; note: string | null; receivedBy: string | null };
    expect(pod.kind).toBe("PHOTO");
    expect(pod.note).toBe("left at door");
    expect(pod.receivedBy).toBe("Tanaka");
    expect(saveFile).toHaveBeenCalledTimes(1);
    const saved = saveFile.mock.calls[0]![0] as { ownerEntity: string; ownerId: string; tenantId: string };
    expect(saved).toMatchObject({ ownerEntity: "tracking.waybill", ownerId: waybillNo, tenantId });

    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods` });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: Array<{ fileId: string }> }).items.map((item) => item.fileId)).toEqual([pod.fileId]);
  });

  it("rejects POD uploads for unknown waybills without storing a file", async () => {
    const response = await uploadPod("WB-MISSING");
    expect(response.statusCode).toBe(404);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("keeps PODs scoped to the tenant", async () => {
    expect((await uploadPod()).statusCode).toBe(201);
    const otherPrincipal: Principal = { ...principal, tenantId: otherTenantId };
    principal = otherPrincipal;
    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods` });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it("enforces the configurable POD requirement on delivery", async () => {
    const policy = await app.inject({
      method: "PUT",
      url: "/api/v1/tracking/pod-policy",
      payload: { requirePodOnDelivery: true },
    });
    expect(policy.statusCode).toBe(200);
    expect(policy.json()).toEqual({ requirePodOnDelivery: true });

    const blocked = await appendEvent(waybillNo, "DELIVERED");
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe("UNPROCESSABLE");

    // The rejected delivery leaves no timeline entry behind.
    const events = await pool.query(`select count(*)::int as count from tracking.event where tenant_id = $1`, [tenantId]);
    expect((events.rows[0] as { count: number }).count).toBe(0);

    expect((await uploadPod()).statusCode).toBe(201);
    const accepted = await appendEvent(waybillNo, "DELIVERED");
    expect(accepted.statusCode).toBe(201);
    expect(waybills.get(waybillKey(tenantId, waybillNo))?.status).toBe("DELIVERED");
  });

  it("allows delivery without a POD by default", async () => {
    const policy = await app.inject({ method: "GET", url: "/api/v1/tracking/pod-policy" });
    expect(policy.json()).toEqual({ requirePodOnDelivery: false });
    expect((await appendEvent(waybillNo, "DELIVERED")).statusCode).toBe(201);
  });

  it("opens one exception per waybill and lists it", async () => {
    expect((await appendEvent(waybillNo, "EXCEPTION", "recipient absent")).statusCode).toBe(201);
    expect((await appendEvent(waybillNo, "EXCEPTION", "recipient absent again")).statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions?waybillNo=${waybillNo}` });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: Array<{ id: string; status: string; note: string | null }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ status: "OPEN", note: "recipient absent" });
  });

  it("tracks redeliver, return and claim actions", async () => {
    await appendEvent(waybillNo, "EXCEPTION", "damaged parcel");
    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions?status=OPEN` });
    const exception = (list.json() as { items: Array<{ id: string }> }).items[0]!;

    const redeliver = await app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${exception.id}/actions`,
      payload: { action: "REDELIVER", note: "retry tomorrow" },
    });
    expect(redeliver.statusCode).toBe(201);
    expect((redeliver.json() as { exception: { status: string; resolution: string | null } }).exception).toMatchObject({
      status: "IN_PROGRESS",
      resolution: null,
    });

    const returned = await app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${exception.id}/actions`,
      payload: { action: "RETURN" },
    });
    expect(returned.statusCode).toBe(201);
    expect((returned.json() as { exception: { status: string; resolution: string | null; resolvedAt: string } }).exception)
      .toMatchObject({ status: "RESOLVED", resolution: "RETURN" });

    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions/${exception.id}` });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { actions: unknown[] }).actions).toHaveLength(2);

    const closed = await app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${exception.id}/actions`,
      payload: { action: "CLAIM" },
    });
    expect(closed.statusCode).toBe(409);
  });

  it("supports claim as a closing action", async () => {
    await appendEvent(waybillNo, "EXCEPTION", "lost");
    const list = await app.inject({ method: "GET", url: "/api/v1/tracking/exceptions?status=OPEN" });
    const exception = (list.json() as { items: Array<{ id: string }> }).items[0]!;
    const claim = await app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${exception.id}/actions`,
      payload: { action: "CLAIM", note: "compensation requested" },
    });
    expect(claim.statusCode).toBe(201);
    expect((claim.json() as { exception: { status: string; resolution: string | null } }).exception).toMatchObject({
      status: "RESOLVED",
      resolution: "CLAIM",
    });
  });

  it("returns 404 for unknown exceptions", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${randomUUID()}/actions`,
      payload: { action: "NOTE", note: "check" },
    });
    expect(response.statusCode).toBe(404);
  });

  function asCustomer(customerId: string): void {
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "customer",
      roles: ["customer"],
      permissions: [],
      customerId,
    };
  }

  function asStaff(permissions: Principal["permissions"]): void {
    principal = { userId: randomUUID(), tenantId, username: "staff", roles: ["staff"], permissions };
  }

  it("lets a bound customer list the PODs of their own waybill", async () => {
    expect((await uploadPod()).statusCode).toBe(201);
    const waybill = waybills.get(waybillKey(tenantId, waybillNo))!;
    asCustomer(waybill.customerId);

    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods` });
    expect(response.statusCode).toBe(200);
    const items = (response.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0]!).sort()).toEqual(
      ["capturedAt", "createdAt", "fileId", "id", "kind", "note", "receivedBy", "uploadedBy", "waybillNo"].sort(),
    );
  });

  it("hides another customer's waybill behind 404 on the list", async () => {
    const ownWaybill = waybills.get(waybillKey(tenantId, waybillNo))!;
    const otherWaybill = seedWaybill(tenantId, "WB-POD-2");
    expect(otherWaybill.customerId).not.toBe(ownWaybill.customerId);
    asCustomer(ownWaybill.customerId);

    const foreign = await app.inject({ method: "GET", url: "/api/v1/tracking/WB-POD-2/pods" });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe("NOT_FOUND");

    const missing = await app.inject({ method: "GET", url: "/api/v1/tracking/WB-MISSING/pods" });
    expect(foreign.statusCode).toBe(missing.statusCode);
    expect(foreign.body).toBe(missing.body);
  });

  it("hides another customer's POD behind 404 on the download route", async () => {
    const ownWaybill = waybills.get(waybillKey(tenantId, waybillNo))!;
    const otherWaybill = seedWaybill(tenantId, "WB-POD-3");
    expect(otherWaybill.customerId).not.toBe(ownWaybill.customerId);

    const otherPod = await uploadPod("WB-POD-3");
    expect(otherPod.statusCode).toBe(201);
    const otherFileId = (otherPod.json() as { fileId: string }).fileId;
    const ownPod = await uploadPod();
    expect(ownPod.statusCode).toBe(201);
    const ownFileId = (ownPod.json() as { fileId: string }).fileId;

    asCustomer(ownWaybill.customerId);

    const foreign = await app.inject({
      method: "GET",
      url: `/api/v1/tracking/WB-POD-3/pods/${otherFileId}`,
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe("NOT_FOUND");

    const own = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${ownFileId}` });
    expect(own.statusCode).toBe(200);
  });

  it("returns not found when a customer lists an unknown waybill", async () => {
    asCustomer(randomUUID());
    const response = await app.inject({ method: "GET", url: "/api/v1/tracking/WB-MISSING/pods" });
    expect(response.statusCode).toBe(404);
  });

  it("rejects staff without tracking:read", async () => {
    asStaff(["billing:read"]);
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods` });
    expect(response.statusCode).toBe(403);
  });

  it("lets staff with tracking:read list PODs", async () => {
    expect((await uploadPod()).statusCode).toBe(201);
    asStaff(["tracking:read"]);
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods` });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  async function openExceptionId(no = waybillNo, note = "damaged parcel"): Promise<string> {
    const response = await appendEvent(no, "EXCEPTION", note);
    expect(response.statusCode).toBe(201);
    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions?status=OPEN&waybillNo=${no}` });
    return (list.json() as { items: Array<{ id: string }> }).items[0]!.id;
  }

  async function claim(exceptionId: string, status: string, note?: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/tracking/exceptions/${exceptionId}/claim`,
      payload: { status, ...(note ? { note } : {}) },
    });
  }

  it("opens a compensation claim and writes an audit entry", async () => {
    const exceptionId = await openExceptionId();
    const response = await claim(exceptionId, "OPEN", "carrier liable");
    expect(response.statusCode).toBe(200);
    const exception = (response.json() as { exception: Record<string, unknown> }).exception;
    expect(exception).toMatchObject({ claimStatus: "OPEN", claimNote: "carrier liable" });
    expect(exception["claimUpdatedAt"]).not.toBeNull();

    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]).toMatchObject({
      action: "tracking.exception.claim",
      entity: "tracking.exception",
      entityId: exceptionId,
      data: { from: "NONE", to: "OPEN", note: "carrier liable" },
    });

    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions/${exceptionId}` });
    expect((detail.json() as { exception: Record<string, unknown> }).exception).toMatchObject({
      claimStatus: "OPEN",
      claimNote: "carrier liable",
    });
  });

  it("approves an open claim", async () => {
    const exceptionId = await openExceptionId();
    expect((await claim(exceptionId, "OPEN")).statusCode).toBe(200);
    const approved = await claim(exceptionId, "APPROVED", "paid 200 CNY");
    expect(approved.statusCode).toBe(200);
    const exception = (approved.json() as { exception: Record<string, unknown> }).exception;
    expect(exception).toMatchObject({ claimStatus: "APPROVED", claimNote: "paid 200 CNY" });
    expect(auditEntries.at(-1)).toMatchObject({ data: { from: "OPEN", to: "APPROVED" } });
  });

  it("rejects an open claim", async () => {
    seedWaybill(tenantId, "WB-CLAIM-2");
    const exceptionId = await openExceptionId("WB-CLAIM-2");
    expect((await claim(exceptionId, "OPEN")).statusCode).toBe(200);
    const rejected = await claim(exceptionId, "REJECTED", "insufficient evidence");
    expect(rejected.statusCode).toBe(200);
    expect((rejected.json() as { exception: Record<string, unknown> }).exception).toMatchObject({
      claimStatus: "REJECTED",
      claimNote: "insufficient evidence",
    });
  });

  it("rejects invalid claim transitions", async () => {
    const exceptionId = await openExceptionId();

    const skipped = await claim(exceptionId, "APPROVED");
    expect(skipped.statusCode).toBe(409);
    expect(skipped.json().error.code).toBe("CONFLICT");

    expect((await claim(exceptionId, "OPEN")).statusCode).toBe(200);
    const reopen = await claim(exceptionId, "OPEN");
    expect(reopen.statusCode).toBe(409);

    expect((await claim(exceptionId, "APPROVED")).statusCode).toBe(200);
    const terminal = await claim(exceptionId, "REJECTED");
    expect(terminal.statusCode).toBe(409);

    // Failed transitions must not write audit entries beyond the successful ones.
    expect(auditEntries).toHaveLength(2);
  });

  it("validates the claim status and note", async () => {
    const exceptionId = await openExceptionId();
    const invalidStatus = await claim(exceptionId, "DONE");
    expect(invalidStatus.statusCode).toBe(400);
    expect(invalidStatus.json().error.code).toBe("VALIDATION_FAILED");

    const longNote = await claim(exceptionId, "OPEN", "x".repeat(1001));
    expect(longNote.statusCode).toBe(400);

    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/exceptions/${exceptionId}` });
    expect((detail.json() as { exception: Record<string, unknown> }).exception).toMatchObject({ claimStatus: "NONE" });
  });

  it("returns 404 when claiming an unknown exception", async () => {
    const response = await claim(randomUUID(), "OPEN");
    expect(response.statusCode).toBe(404);
    expect(auditEntries).toHaveLength(0);
  });

  it("resolves open exceptions when the waybill is delivered", async () => {
    await appendEvent(waybillNo, "EXCEPTION", "delayed");
    expect((await uploadPod()).statusCode).toBe(201);
    expect((await appendEvent(waybillNo, "DELIVERED")).statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/api/v1/tracking/exceptions?status=OPEN" });
    expect((list.json() as { items: unknown[] }).items).toHaveLength(0);
    const resolved = await app.inject({ method: "GET", url: "/api/v1/tracking/exceptions?status=RESOLVED" });
    expect((resolved.json() as { items: Array<{ resolution: string | null }> }).items[0]?.resolution).toBe("DELIVERED");
  });
});
