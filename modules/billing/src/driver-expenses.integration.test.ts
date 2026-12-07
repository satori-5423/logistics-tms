import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createBillingTestApp,
  createTestPool,
  deleteBillingTenantRows,
  prepareBillingDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareBillingDatabase(pool);
const tenantA = randomUUID();
const tenantB = randomUUID();
const driverA = randomUUID();
const driverB = randomUUID();
const waybillA = "WB-DRIVER-EXP-001";
const waybillB = "WB-DRIVER-EXP-002";
const waybillOtherTenant = "WB-DRIVER-EXP-003";
const assignments = new Map<string, string>([
  [`${tenantA}:${waybillA}`, driverA],
  [`${tenantA}:${waybillB}`, driverB],
  [`${tenantB}:${waybillOtherTenant}`, driverB],
]);

interface AuditEntry {
  action: string;
  entity: string;
  entityId: string;
  data: Record<string, unknown>;
}

const audits: AuditEntry[] = [];

const staff: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "viewer",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "staff",
  roles: ["staff"],
  permissions: [],
};

const driverPrincipal: Principal = {
  userId: driverA,
  tenantId: tenantA,
  username: "driver-a",
  roles: ["driver"],
  permissions: ["driver:read", "driver:write"],
};

function makeApp(
  principal: Principal,
  tenantId = tenantA,
  transport: Record<string, unknown> = {
    getDriverUserId: async (tenant: string, waybillNo: string) =>
      assignments.get(`${tenant}:${waybillNo}`) ?? null,
  },
) {
  return createBillingTestApp(pool, principal, {
    tenantId,
    clock: () => new Date("2026-12-15T10:00:00.000Z"),
    ports: {
      transport,
      audit: {
        record: async (input: AuditEntry) => {
          audits.push(input);
        },
      },
    },
  });
}

interface ExpenseResponse {
  id: string;
  waybillNo: string;
  driverUserId: string;
  category: string;
  amount: number;
  currency: string;
  incurredOn: string;
  note: string | null;
  status: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
}

let staffApp: ReturnType<typeof makeApp>;

beforeAll(async () => {
  if (!databaseReady) return;
  staffApp = makeApp(staff);
  await staffApp.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  audits.length = 0;
  await deleteBillingTenantRows(pool, "driver_expense", [tenantA, tenantB]);
});

afterAll(async () => {
  await staffApp?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("driver expenses", () => {
  it("lets an assigned driver submit and list expenses", async () => {
    const app = makeApp(driverPrincipal);
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/driver/waybills/${waybillA}/expenses`,
      payload: {
        category: "TOLL",
        amount: 1200,
        currency: "cny",
        incurredOn: "2026-12-10",
        note: "Bridge toll",
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      waybillNo: waybillA,
      driverUserId: driverA,
      category: "TOLL",
      amount: 1200,
      currency: "CNY",
      incurredOn: "2026-12-10",
      note: "Bridge toll",
      status: "SUBMITTED",
      reviewedBy: null,
      reviewNote: null,
      reviewedAt: null,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/driver/waybills/${waybillA}/expenses`,
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: ExpenseResponse[] }).items).toHaveLength(1);

    expect(audits[0]).toMatchObject({
      action: "driver_expense.submit",
      entity: "driver_expense",
      data: { waybillNo: waybillA, category: "TOLL", amount: 1200, currency: "CNY" },
    });
    await app.close();
  });

  it("returns 404 for unassigned, other-driver and unknown waybills", async () => {
    const app = makeApp(driverPrincipal);
    await app.ready();
    const unassigned = await app.inject({
      method: "POST",
      url: "/api/v1/driver/waybills/WB-UNASSIGNED/expenses",
      payload: {
        category: "FUEL",
        amount: 500,
        currency: "CNY",
        incurredOn: "2026-12-10",
      },
    });
    expect(unassigned.statusCode).toBe(404);

    const otherDriver = await app.inject({
      method: "GET",
      url: `/api/v1/driver/waybills/${waybillB}/expenses`,
    });
    expect(otherDriver.statusCode).toBe(404);

    const unknown = await app.inject({
      method: "GET",
      url: "/api/v1/driver/waybills/WB-MISSING/expenses",
    });
    expect(unknown.statusCode).toBe(404);

    const driverBApp = makeApp({ ...driverPrincipal, userId: driverB, username: "driver-b" });
    await driverBApp.ready();
    const otherTenantWaybill = await driverBApp.inject({
      method: "GET",
      url: `/api/v1/driver/waybills/${waybillOtherTenant}/expenses`,
    });
    expect(otherTenantWaybill.statusCode).toBe(404);
    await driverBApp.close();
    await app.close();
  });

  it("validates submitted expense fields", async () => {
    const app = makeApp(driverPrincipal);
    await app.ready();
    const cases: Array<{ payload: Record<string, unknown>; status: number }> = [
      {
        payload: {
          category: "TOLL",
          amount: 0,
          currency: "CNY",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: -1,
          currency: "CNY",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 1.5,
          currency: "CNY",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 2_147_483_648,
          currency: "CNY",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "MEAL",
          amount: 100,
          currency: "CNY",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 100,
          currency: "CN",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 100,
          currency: "CN1",
          incurredOn: "2026-12-10",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 100,
          currency: "CNY",
          incurredOn: "2026-02-30",
        },
        status: 400,
      },
      {
        payload: {
          category: "TOLL",
          amount: 100,
          currency: "CNY",
          incurredOn: "2026-12-10",
          note: "x".repeat(501),
        },
        status: 400,
      },
    ];
    for (const entry of cases) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/driver/waybills/${waybillA}/expenses`,
        payload: entry.payload,
      });
      expect(response.statusCode, JSON.stringify(entry.payload)).toBe(entry.status);
    }
    await app.close();
  });

  it("lists and filters expenses for billing and isolates tenants", async () => {
    await submitExpense(driverPrincipal, waybillA, "TOLL", 1200);
    await submitExpense(
      { ...driverPrincipal, userId: driverB, username: "driver-b" },
      waybillB,
      "PARKING",
      300,
    );
    await submitExpense(
      { ...driverPrincipal, userId: driverB, tenantId: tenantB, username: "driver-b" },
      waybillOtherTenant,
      "FUEL",
      900,
      undefined,
      tenantB,
    );

    const all = await staffApp.inject({ method: "GET", url: "/api/v1/billing/driver-expenses" });
    expect(all.statusCode).toBe(200);
    expect((all.json() as { items: ExpenseResponse[] }).items).toHaveLength(2);

    const byWaybill = await staffApp.inject({
      method: "GET",
      url: `/api/v1/billing/driver-expenses?waybillNo=${waybillA}`,
    });
    expect((byWaybill.json() as { items: ExpenseResponse[] }).items).toHaveLength(1);

    const byStatus = await staffApp.inject({
      method: "GET",
      url: "/api/v1/billing/driver-expenses?status=APPROVED",
    });
    expect((byStatus.json() as { items: ExpenseResponse[] }).items).toEqual([]);

    const otherStaff: Principal = {
      ...staff,
      userId: randomUUID(),
      tenantId: tenantB,
    };
    const otherApp = makeApp(otherStaff, tenantB);
    await otherApp.ready();
    const otherList = await otherApp.inject({
      method: "GET",
      url: "/api/v1/billing/driver-expenses",
    });
    expect(otherList.statusCode).toBe(200);
    expect((otherList.json() as { items: ExpenseResponse[] }).items).toHaveLength(1);
    await otherApp.close();
  });

  it("approves and rejects only submitted expenses", async () => {
    const approvedId = await submitExpense(driverPrincipal, waybillA, "TOLL", 1200, "Waybill A");
    const rejectedId = await submitExpense(
      { ...driverPrincipal, userId: driverB, username: "driver-b" },
      waybillB,
      "FUEL",
      700,
    );

    const approved = await staffApp.inject({
      method: "POST",
      url: `/api/v1/billing/driver-expenses/${approvedId}/approve`,
      payload: { note: "Approved by finance" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      id: approvedId,
      status: "APPROVED",
      reviewedBy: staff.userId,
      reviewNote: "Approved by finance",
    });
    expect((approved.json() as ExpenseResponse).reviewedAt).not.toBeNull();

    const rejected = await staffApp.inject({
      method: "POST",
      url: `/api/v1/billing/driver-expenses/${rejectedId}/reject`,
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({ id: rejectedId, status: "REJECTED", reviewNote: null });

    expect(
      (
        await staffApp.inject({
          method: "POST",
          url: `/api/v1/billing/driver-expenses/${approvedId}/reject`,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await staffApp.inject({
          method: "POST",
          url: `/api/v1/billing/driver-expenses/${rejectedId}/approve`,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await staffApp.inject({
          method: "POST",
          url: `/api/v1/billing/driver-expenses/${randomUUID()}/approve`,
        })
      ).statusCode,
    ).toBe(404);

    expect(audits.some((entry) => entry.action === "driver_expense.approve")).toBe(true);
    expect(audits.some((entry) => entry.action === "driver_expense.reject")).toBe(true);

    const otherStaff: Principal = { ...staff, userId: randomUUID(), tenantId: tenantB };
    const otherApp = makeApp(otherStaff, tenantB);
    await otherApp.ready();
    expect(
      (
        await otherApp.inject({
          method: "POST",
          url: `/api/v1/billing/driver-expenses/${approvedId}/approve`,
        })
      ).statusCode,
    ).toBe(404);
    await otherApp.close();
  });

  it("enforces permissions and the transport assignment capability", async () => {
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    expect(
      (await viewerApp.inject({ method: "GET", url: "/api/v1/billing/driver-expenses" })).statusCode,
    ).toBe(200);
    expect(
      (
        await viewerApp.inject({
          method: "POST",
          url: `/api/v1/billing/driver-expenses/${randomUUID()}/approve`,
        })
      ).statusCode,
    ).toBe(403);
    await viewerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    expect(
      (await outsiderApp.inject({ method: "GET", url: "/api/v1/billing/driver-expenses" })).statusCode,
    ).toBe(403);
    await outsiderApp.close();

    const staffDriverApp = makeApp(staff);
    await staffDriverApp.ready();
    expect(
      (
        await staffDriverApp.inject({
          method: "POST",
          url: `/api/v1/driver/waybills/${waybillA}/expenses`,
          payload: {
            category: "TOLL",
            amount: 100,
            currency: "CNY",
            incurredOn: "2026-12-10",
          },
        })
      ).statusCode,
    ).toBe(403);
    await staffDriverApp.close();

    const noPortApp = makeApp(driverPrincipal, tenantA, {});
    await noPortApp.ready();
    expect(
      (
        await noPortApp.inject({
          method: "GET",
          url: `/api/v1/driver/waybills/${waybillA}/expenses`,
        })
      ).statusCode,
    ).toBe(404);
    await noPortApp.close();
  });
});

async function submitExpense(
  principal: Principal,
  waybillNo: string,
  category: string,
  amount: number,
  note?: string,
  tenantId = tenantA,
): Promise<string> {
  const app = makeApp(principal, tenantId);
  await app.ready();
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/driver/waybills/${waybillNo}/expenses`,
    payload: {
      category,
      amount,
      currency: "CNY",
      incurredOn: "2026-12-10",
      ...(note === undefined ? {} : { note }),
    },
  });
  expect(response.statusCode).toBe(201);
  await app.close();
  return (response.json() as ExpenseResponse).id;
}
