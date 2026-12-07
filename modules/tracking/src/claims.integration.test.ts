import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Principal, Waybill } from "@logistics/contracts";
import {
  createAuditCapture,
  createFakeTransport,
  createTestPool,
  createTrackingContext,
  createTrackingTestApp,
  deleteTrackingTenantData,
  describeWithDb,
  prepareTrackingDatabase,
  sampleWaybill,
  waybillKey,
} from "./test-support.ts";

describeWithDb("customer claims", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const waybillNo = "WB-CLAIM-1";
  const otherWaybillNo = "WB-CLAIM-2";

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybills: Map<string, Waybill>;
  let auditEntries: Array<Record<string, unknown>>;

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
    waybills = new Map([
      [waybillKey(tenantId, waybillNo), sampleWaybill(tenantId, waybillNo, { customerId: customerA })],
      [waybillKey(tenantId, otherWaybillNo), sampleWaybill(tenantId, otherWaybillNo, { customerId: customerB })],
      [
        waybillKey(otherTenantId, "WB-OTHER-TENANT"),
        sampleWaybill(otherTenantId, "WB-OTHER-TENANT", { customerId: customerA }),
      ],
    ]);
    const audit = createAuditCapture();
    auditEntries = audit.entries;
    const transport = createFakeTransport(waybills);
    const ctx = createTrackingContext({ pool, tenantId, transport, audit: audit.port });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });

    asCustomer(customerA);
  });

  function asCustomer(customerId: string | undefined, tenant = tenantId): void {
    principal = {
      userId: randomUUID(),
      tenantId: tenant,
      username: "customer",
      roles: ["customer"],
      permissions: [],
      ...(customerId ? { customerId } : {}),
    };
  }

  function asStaff(permissions: Principal["permissions"], tenant = tenantId): void {
    principal = { userId: randomUUID(), tenantId: tenant, username: "staff", roles: ["staff"], permissions };
  }

  async function submitClaim(payload: Record<string, unknown>) {
    return app.inject({ method: "POST", url: "/api/v1/customer/claims", payload });
  }

  async function listCustomerClaims() {
    return app.inject({ method: "GET", url: "/api/v1/customer/claims" });
  }

  async function listStaffClaims(query = "") {
    return app.inject({ method: "GET", url: `/api/v1/tracking/claims${query}` });
  }

  async function resolveClaim(id: string, payload: Record<string, unknown>) {
    return app.inject({
      method: "POST",
      url: `/api/v1/tracking/claims/${id}/resolve`,
      payload,
    });
  }

  async function createOpenClaim(payload: Record<string, unknown> = {}): Promise<{ id: string }> {
    const response = await submitClaim({
      waybillNo,
      type: "DAMAGE",
      description: "carton crushed",
      ...payload,
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string };
  }

  it("lets a bound customer submit a claim with amount and currency", async () => {
    const response = await submitClaim({
      waybillNo,
      type: "DAMAGE",
      description: "  carton crushed  ",
      amount: 1500,
      currency: "cny",
    });
    expect(response.statusCode).toBe(201);
    const claim = response.json() as Record<string, unknown>;
    expect(claim).toMatchObject({
      waybillNo,
      customerId: customerA,
      claimType: "DAMAGE",
      description: "carton crushed",
      amount: 1500,
      currency: "CNY",
      status: "OPEN",
      submittedBy: principal.userId,
      reviewedBy: null,
      reviewNote: null,
      reviewedAt: null,
    });
    expect(claim["id"]).toEqual(expect.any(String));

    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]).toMatchObject({
      action: "claim.create",
      entity: "tracking.claim",
      entityId: claim["id"],
      data: { waybillNo, claimType: "DAMAGE", amount: 1500, currency: "CNY" },
    });
  });

  it("allows a claim without compensation amount", async () => {
    const response = await submitClaim({ waybillNo, type: "DELAY", description: "delivered late" });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ amount: null, currency: null, status: "OPEN" });
  });

  it("validates claim payloads", async () => {
    const base = { waybillNo, type: "DAMAGE", description: "broken" };
    expect((await submitClaim({ ...base, amount: 100 })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, currency: "CNY" })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, amount: -1, currency: "CNY" })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, amount: 1.5, currency: "CNY" })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, amount: 100, currency: "CN" })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, description: "   " })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, description: "x".repeat(2001) })).statusCode).toBe(400);
    expect((await submitClaim({ ...base, type: "OTHER_TYPE" })).statusCode).toBe(400);
  });

  it("hides unknown, other-customer and cross-tenant waybills behind 404", async () => {
    expect((await submitClaim({ waybillNo: "WB-MISSING", type: "LOSS", description: "lost" })).statusCode).toBe(404);
    expect(
      (await submitClaim({ waybillNo: otherWaybillNo, type: "LOSS", description: "lost" })).statusCode,
    ).toBe(404);
    expect(
      (await submitClaim({ waybillNo: "WB-OTHER-TENANT", type: "LOSS", description: "lost" })).statusCode,
    ).toBe(404);
    expect(auditEntries).toHaveLength(0);
  });

  it("rejects unbound customer accounts", async () => {
    asCustomer(undefined);
    expect((await submitClaim({ waybillNo, type: "DAMAGE", description: "broken" })).statusCode).toBe(403);
    expect((await listCustomerClaims()).statusCode).toBe(403);
  });

  it("lists only the caller customer claims newest first", async () => {
    const first = await createOpenClaim({ description: "first" });
    const second = await createOpenClaim({ description: "second" });
    await pool.query(`update tracking.claim set created_at = $2 where id = $1`, [
      first.id,
      "2026-12-01T00:00:00.000Z",
    ]);
    await pool.query(`update tracking.claim set created_at = $2 where id = $1`, [
      second.id,
      "2026-12-02T00:00:00.000Z",
    ]);

    const own = await listCustomerClaims();
    expect(own.statusCode).toBe(200);
    const items = (own.json() as { items: Array<{ id: string }> }).items;
    expect(items.map((item) => item.id)).toEqual([second.id, first.id]);

    asCustomer(customerB);
    const other = await listCustomerClaims();
    expect((other.json() as { items: unknown[] }).items).toEqual([]);

    asCustomer(customerA, otherTenantId);
    expect(((await listCustomerClaims()).json() as { items: unknown[] }).items).toEqual([]);
  });

  it("lets staff list claims with filters and enforces tracking:read", async () => {
    await createOpenClaim({ description: "one" });
    asCustomer(customerB);
    await createOpenClaim({ description: "two", waybillNo: otherWaybillNo, type: "LOSS" });

    asStaff(["tracking:read"]);
    const all = await listStaffClaims();
    expect(all.statusCode).toBe(200);
    expect((all.json() as { items: unknown[] }).items).toHaveLength(2);

    const filtered = await listStaffClaims(`?waybillNo=${otherWaybillNo}&status=OPEN`);
    expect((filtered.json() as { items: unknown[] }).items).toHaveLength(1);

    asStaff(["tracking:read"], otherTenantId);
    expect(((await listStaffClaims()).json() as { items: unknown[] }).items).toEqual([]);

    asStaff([]);
    expect((await listStaffClaims()).statusCode).toBe(403);
  });

  it("lets staff accept or reject open claims", async () => {
    const accepted = await createOpenClaim();
    const rejected = await createOpenClaim();
    asStaff(["tracking:read", "tracking:write"]);
    const approveResponse = await resolveClaim(accepted.id, { status: "ACCEPTED", note: "approved" });
    expect(approveResponse.statusCode).toBe(200);
    expect(approveResponse.json()).toMatchObject({
      id: accepted.id,
      status: "ACCEPTED",
      reviewedBy: principal.userId,
      reviewNote: "approved",
    });
    expect((approveResponse.json() as { reviewedAt: string | null }).reviewedAt).not.toBeNull();
    expect(auditEntries.at(-1)).toMatchObject({
      action: "claim.resolve",
      entityId: accepted.id,
      data: { status: "ACCEPTED", note: "approved" },
    });

    const rejectResponse = await resolveClaim(rejected.id, { status: "REJECTED" });
    expect(rejectResponse.statusCode).toBe(200);
    expect(rejectResponse.json()).toMatchObject({ status: "REJECTED", reviewNote: null });

    const again = await resolveClaim(accepted.id, { status: "REJECTED" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("CONFLICT");
  });

  it("validates resolve input and hides unknown or cross-tenant claims", async () => {
    const claim = await createOpenClaim();
    asStaff(["tracking:read", "tracking:write"]);

    expect((await resolveClaim(claim.id, { status: "OPEN" })).statusCode).toBe(400);
    expect((await resolveClaim(claim.id, { status: "PENDING" })).statusCode).toBe(400);
    expect((await resolveClaim(randomUUID(), { status: "ACCEPTED" })).statusCode).toBe(404);

    asStaff(["tracking:read", "tracking:write"], otherTenantId);
    expect((await resolveClaim(claim.id, { status: "ACCEPTED" })).statusCode).toBe(404);

    asStaff(["tracking:read"]);
    expect((await resolveClaim(claim.id, { status: "ACCEPTED" })).statusCode).toBe(403);
  });
});
