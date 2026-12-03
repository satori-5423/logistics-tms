import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { FileObject, FilePort, Principal, Waybill } from "@logistics/contracts";
import {
  createFakeTransport,
  createTestPool,
  createTrackingContext,
  createTrackingTestApp,
  deleteTrackingTenantData,
  describeWithDb,
  multipartBody,
  prepareTrackingDatabase,
  sampleWaybill,
  waybillKey,
} from "./test-support.ts";

describeWithDb("driver tracking routes", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-DRIVER-1";
  const driverUserId = randomUUID();

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
  let waybills: Map<string, Waybill>;
  let assignments: Map<string, string>;
  let saveFile: ReturnType<typeof vi.fn<FilePort["save"]>>;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTrackingDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    await deleteTrackingTenantData(pool, [tenantId, otherTenantId]);
  });

  beforeEach(async () => {
    assignments = new Map();
    assignments.set(waybillKey(tenantId, waybillNo), driverUserId);
    principal = {
      userId: driverUserId,
      tenantId,
      username: "driver",
      roles: ["driver"],
      permissions: ["driver:read", "driver:write"],
    };
    waybill = sampleWaybill(tenantId, waybillNo, { status: "OUT_FOR_DELIVERY" });
    waybills = new Map([[waybillKey(tenantId, waybillNo), waybill]]);
    saveFile = vi.fn<FilePort["save"]>(async (input) => {
      return {
        id: randomUUID(),
        filename: input.filename,
        contentType: input.contentType,
        sizeBytes: input.data.byteLength,
        createdAt: new Date().toISOString(),
      } satisfies FileObject;
    });
    await buildApp();
  });

  async function buildApp(options: { withDriverPort?: boolean } = {}): Promise<void> {
    const withDriverPort = options.withDriverPort ?? true;
    const transport = createFakeTransport(
      waybills,
      withDriverPort
        ? {
            getDriverUserId: async (tenant: string, no: string) => assignments.get(waybillKey(tenant, no)) ?? null,
          }
        : {},
    );
    const ctx = createTrackingContext({
      pool,
      tenantId,
      transport,
      files: { save: saveFile, get: async () => null },
    });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal, multipart: true });
  }

  async function postEvent(no = waybillNo, payload: Record<string, unknown> = { status: "IN_TRANSIT" }) {
    return app.inject({ method: "POST", url: `/api/v1/driver/waybills/${no}/events`, payload });
  }

  async function getDetail(no = waybillNo) {
    return app.inject({ method: "GET", url: `/api/v1/driver/waybills/${no}` });
  }

  async function uploadPod(no = waybillNo, query = "") {
    const body = multipartBody("pod.jpg", "image/jpeg", "fake-jpeg-bytes");
    return app.inject({
      method: "POST",
      url: `/api/v1/driver/waybills/${no}/pods${query}`,
      headers: body.headers,
      payload: body.payload,
    });
  }

  async function counts(): Promise<{ events: number; pods: number }> {
    const events = await pool.query<{ count: number }>(
      `select count(*)::int as count from tracking.event where tenant_id = $1`,
      [tenantId],
    );
    const pods = await pool.query<{ count: number }>(
      `select count(*)::int as count from tracking.pod where tenant_id = $1`,
      [tenantId],
    );
    return { events: events.rows[0]!.count, pods: pods.rows[0]!.count };
  }

  it("returns the assigned waybill with chronological events and PODs", async () => {
    await postEvent(waybillNo, { status: "IN_TRANSIT", occurredAt: "2026-12-13T08:00:00.000Z" });
    await postEvent(waybillNo, { status: "OUT_FOR_DELIVERY", occurredAt: "2026-12-13T09:30:00.000Z" });
    const pod = await uploadPod(waybillNo, "?kind=PHOTO&note=left at door");
    expect(pod.statusCode).toBe(201);

    const response = await getDetail();
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      waybill: Record<string, unknown>;
      events: Array<{ status: string; occurredAt: string }>;
      pods: Array<{ fileId: string; kind: string; note: string | null }>;
    };
    expect(body.waybill).toEqual({
      id: waybill.id,
      waybillNo,
      orderId: waybill.orderId,
      customerId: waybill.customerId,
      status: waybill.status,
      originCity: "Shanghai",
      destinationCity: "Osaka",
      estimatedDelivery: null,
      createdAt: waybill.createdAt,
    });
    expect(body.events.map((event) => event.status)).toEqual(["IN_TRANSIT", "OUT_FOR_DELIVERY"]);
    expect(body.events.map((event) => event.occurredAt)).toEqual([
      "2026-12-13T08:00:00.000Z",
      "2026-12-13T09:30:00.000Z",
    ]);
    expect(body.pods).toHaveLength(1);
    expect(body.pods[0]).toMatchObject({ kind: "PHOTO", note: "left at door" });
    expect(body.pods[0]).not.toHaveProperty("data");
  });

  it("lets the assigned driver report events", async () => {
    const response = await postEvent(waybillNo, { status: "IN_TRANSIT", location: "Osaka" });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ waybillNo, status: "IN_TRANSIT", location: "Osaka" });
    expect((await counts()).events).toBe(1);
  });

  it("ignores a waybillNo supplied in the driver event body", async () => {
    const response = await postEvent(waybillNo, { waybillNo: "WB-OTHER", status: "IN_TRANSIT" });
    expect(response.statusCode).toBe(201);
    const { rows } = await pool.query<{ waybill_no: string }>(
      `select waybill_no from tracking.event where tenant_id = $1`,
      [tenantId],
    );
    expect(rows.map((row) => row.waybill_no)).toEqual([waybillNo]);
  });

  it("lets the assigned driver upload a POD", async () => {
    const response = await uploadPod(waybillNo, "?kind=SIGNATURE&note=signed&receivedBy=Tanaka");
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ waybillNo, kind: "SIGNATURE", note: "signed", receivedBy: "Tanaka" });
    expect(saveFile).toHaveBeenCalledTimes(1);

    const { rows } = await pool.query<{ uploaded_by: string; kind: string }>(
      `select uploaded_by, kind from tracking.pod where tenant_id = $1`,
      [tenantId],
    );
    expect(rows).toEqual([{ uploaded_by: driverUserId, kind: "SIGNATURE" }]);
  });

  it("hides waybills assigned to another driver", async () => {
    principal = { ...principal, userId: randomUUID() };
    expect((await getDetail()).statusCode).toBe(404);
    expect((await postEvent()).statusCode).toBe(404);
    expect((await uploadPod()).statusCode).toBe(404);
    expect(await counts()).toEqual({ events: 0, pods: 0 });
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("hides unassigned and unknown waybills", async () => {
    assignments.delete(waybillKey(tenantId, waybillNo));
    expect((await getDetail()).statusCode).toBe(404);
    expect((await postEvent()).statusCode).toBe(404);
    expect((await uploadPod()).statusCode).toBe(404);

    assignments.set(waybillKey(tenantId, "WB-UNKNOWN"), driverUserId);
    expect((await getDetail("WB-UNKNOWN")).statusCode).toBe(404);
    expect((await postEvent("WB-UNKNOWN")).statusCode).toBe(404);
    expect((await uploadPod("WB-UNKNOWN")).statusCode).toBe(404);
    expect(await counts()).toEqual({ events: 0, pods: 0 });
  });

  it("does not leak assignments from another tenant", async () => {
    assignments.delete(waybillKey(tenantId, waybillNo));
    assignments.set(waybillKey(otherTenantId, waybillNo), driverUserId);

    expect((await getDetail()).statusCode).toBe(404);
    expect((await postEvent()).statusCode).toBe(404);
    expect((await uploadPod()).statusCode).toBe(404);
    expect(await counts()).toEqual({ events: 0, pods: 0 });
  });

  it("returns 404 when the transport port cannot report drivers", async () => {
    await app.close();
    await buildApp({ withDriverPort: false });

    expect((await getDetail()).statusCode).toBe(404);
    expect((await postEvent()).statusCode).toBe(404);
    expect((await uploadPod()).statusCode).toBe(404);
    expect(await counts()).toEqual({ events: 0, pods: 0 });
  });

  it("requires driver:write for writes and driver:read for the detail", async () => {
    principal = { ...principal, permissions: ["driver:read"] };
    expect((await getDetail()).statusCode).toBe(200);
    expect((await postEvent()).statusCode).toBe(403);
    expect((await uploadPod()).statusCode).toBe(403);

    principal = { ...principal, permissions: [] };
    expect((await getDetail()).statusCode).toBe(403);
  });

  it("keeps uniform 404 before body validation", async () => {
    principal = { ...principal, userId: randomUUID() };
    expect((await postEvent(waybillNo, { status: "NOT_A_STATUS" })).statusCode).toBe(404);
    expect((await postEvent(waybillNo, {})).statusCode).toBe(404);

    principal = { ...principal, userId: driverUserId };
    expect((await postEvent(waybillNo, { status: "NOT_A_STATUS" })).statusCode).toBe(400);
  });
});
