import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const otherTenantId = randomUUID();
const customerId = randomUUID();
const carrierA = randomUUID();
const carrierB = randomUUID();
const auditActions: string[] = [];
let app: FastifyInstance;

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const readonly: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "viewer",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const noPermissions: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: [],
};

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(
      `billing settlement tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

function makeApp(principal: Principal): FastifyInstance {
  const instance = Fastify();
  instance.decorateRequest("principal", null);
  instance.addHook("onRequest", async (request) => {
    request.principal = principal;
  });
  instance.setErrorHandler((rawError, _request, reply) => {
    const error = rawError as Error & { statusCode?: number };
    if (error instanceof AppError) {
      reply.status(error.status).send({ error: { code: error.code, message: error.message } });
      return;
    }
    reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
  });

  const ctx = {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-03-20T10:00:00.000Z") },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: connectionString,
      jwtSecret: "test",
      defaultTenantId: tenantId,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing: new BillingService(pool, { publish: async () => undefined }),
      reference: { next: async () => 1 },
      audit: {
        record: async (input: { action: string }) => {
          auditActions.push(input.action);
        },
      },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertCharge(input: {
  tenantId: string;
  carrierId: string;
  createdAt: string;
}): Promise<string> {
  const orderId = randomUUID();
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency,
        origin_city, destination_city, carrier_id, carrier_name, created_at)
     values ($1, $2, $3, $4, $5, 'Freight charge', 5000, 'CNY',
             'Shanghai', 'Beijing', $6, 'Carrier', $7)`,
    [
      randomUUID(),
      input.tenantId,
      customerId,
      orderId,
      `WB-${randomUUID()}`,
      input.carrierId,
      input.createdAt,
    ],
  );
  return orderId;
}

async function createCost(input: {
  tenantId?: string;
  carrierId: string;
  incurredOn: string;
  amount?: number;
  createdAt?: string;
}): Promise<string> {
  const tenant = input.tenantId ?? tenantId;
  const orderId = await insertCharge({
    tenantId: tenant,
    carrierId: input.carrierId,
    createdAt: input.createdAt ?? "2026-03-10T12:00:00.000Z",
  });
  const targetApp = tenant === tenantId ? app : makeApp({ ...staff, tenantId: tenant });
  if (targetApp !== app) await targetApp.ready();
  const response = await targetApp.inject({
    method: "POST",
    url: "/api/v1/carrier-costs",
    payload: {
      orderId,
      amount: { amount: input.amount ?? 1000, currency: "CNY" },
      incurredOn: input.incurredOn,
    },
  });
  expect(response.statusCode).toBe(201);
  if (targetApp !== app) await targetApp.close();
  return (response.json() as { id: string }).id;
}

async function updateSettlement(
  costId: string,
  status: string,
  paymentReference?: string,
): Promise<{ statusCode: number; body: SettlementResponse }> {
  const response = await app.inject({
    method: "PATCH",
    url: `/api/v1/carrier-costs/${costId}/settlement`,
    payload: { status, ...(paymentReference !== undefined ? { paymentReference } : {}) },
  });
  return { statusCode: response.statusCode, body: response.json() as SettlementResponse };
}

interface SettlementResponse {
  costId: string;
  carrierId: string | null;
  status: string;
  approvedAt: string | null;
  approvedBy: string | null;
  paidAt: string | null;
  paymentReference: string | null;
  amount: { amount: number; currency: string };
  incurredOn: string;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.carrier_cost where tenant_id = any($1)", [
    [tenantId, otherTenantId],
  ]);
  await pool.query("delete from billing.margin_daily where tenant_id = any($1)", [
    [tenantId, otherTenantId],
  ]);
  await pool.query("delete from billing.charge where tenant_id = any($1)", [
    [tenantId, otherTenantId],
  ]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("carrier cost settlements", () => {
  it("starts every carrier cost as pending and lists it", async () => {
    const costId = await createCost({ carrierId: carrierA, incurredOn: "2026-03-15" });

    const list = await app.inject({ method: "GET", url: "/api/v1/carrier-costs/settlements" });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: SettlementResponse[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      costId,
      carrierId: carrierA,
      status: "PENDING",
      approvedAt: null,
      paidAt: null,
      paymentReference: null,
      incurredOn: "2026-03-15",
      amount: { amount: 1000, currency: "CNY" },
    });
  });

  it("enforces the settlement state machine", async () => {
    const approvedCost = await createCost({ carrierId: carrierA, incurredOn: "2026-03-10" });
    const disputedCost = await createCost({ carrierId: carrierA, incurredOn: "2026-03-11" });
    const invalidCost = await createCost({ carrierId: carrierA, incurredOn: "2026-03-12" });

    const approved = await updateSettlement(approvedCost, "APPROVED");
    expect(approved.statusCode).toBe(200);
    expect(approved.body.status).toBe("APPROVED");
    expect(approved.body.approvedAt).not.toBeNull();
    expect(approved.body.approvedBy).toBe(staff.userId);
    expect(approved.body.paidAt).toBeNull();

    const paid = await updateSettlement(approvedCost, "PAID", "PAY-2026-001");
    expect(paid.statusCode).toBe(200);
    expect(paid.body.status).toBe("PAID");
    expect(paid.body.paidAt).not.toBeNull();
    expect(paid.body.paymentReference).toBe("PAY-2026-001");

    expect((await updateSettlement(approvedCost, "DISPUTED")).statusCode).toBe(409);

    expect((await updateSettlement(disputedCost, "DISPUTED")).statusCode).toBe(200);
    const disputed = await updateSettlement(disputedCost, "APPROVED");
    expect(disputed.statusCode).toBe(200);
    expect(disputed.body.status).toBe("APPROVED");

    expect((await updateSettlement(invalidCost, "PAID")).statusCode).toBe(409);
    expect((await updateSettlement(invalidCost, "PENDING")).statusCode).toBe(409);

    const referenceOnApprove = await updateSettlement(disputedCost, "APPROVED", "nope");
    expect(referenceOnApprove.statusCode).toBe(400);

    expect(auditActions).toContain("carrier_cost.settlement.update");
  });

  it("filters by status, carrier, date and limit", async () => {
    const pending = await createCost({ carrierId: carrierA, incurredOn: "2026-03-10" });
    const approved = await createCost({ carrierId: carrierA, incurredOn: "2026-03-15" });
    const paid = await createCost({ carrierId: carrierB, incurredOn: "2026-03-20" });
    const disputed = await createCost({ carrierId: carrierB, incurredOn: "2026-03-25" });

    await updateSettlement(approved, "APPROVED");
    await updateSettlement(paid, "APPROVED");
    await updateSettlement(paid, "PAID", "PAY-2");
    await updateSettlement(disputed, "DISPUTED");

    const all = await app.inject({ method: "GET", url: "/api/v1/carrier-costs/settlements" });
    expect((all.json() as { items: SettlementResponse[] }).items.map((item) => item.costId)).toEqual(
      [disputed, paid, approved, pending],
    );

    const byStatus = await app.inject({
      method: "GET",
      url: "/api/v1/carrier-costs/settlements?status=APPROVED",
    });
    expect((byStatus.json() as { items: SettlementResponse[] }).items.map((item) => item.costId)).toEqual([
      approved,
    ]);

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/carrier-costs/settlements?carrierId=${carrierA}`,
    });
    expect((byCarrier.json() as { items: SettlementResponse[] }).items.map((item) => item.costId)).toEqual([
      approved,
      pending,
    ]);

    const byDate = await app.inject({
      method: "GET",
      url: "/api/v1/carrier-costs/settlements?from=2026-03-18&to=2026-03-22",
    });
    expect((byDate.json() as { items: SettlementResponse[] }).items.map((item) => item.costId)).toEqual([
      paid,
    ]);

    const limited = await app.inject({
      method: "GET",
      url: "/api/v1/carrier-costs/settlements?limit=2",
    });
    expect((limited.json() as { items: SettlementResponse[] }).items).toHaveLength(2);

    const invalidRange = await app.inject({
      method: "GET",
      url: "/api/v1/carrier-costs/settlements?from=2026-03-25&to=2026-03-10",
    });
    expect(invalidRange.statusCode).toBe(400);
  });

  it("requires permissions and hides other tenants", async () => {
    const costId = await createCost({ carrierId: carrierA, incurredOn: "2026-03-15" });

    const readonlyApp = makeApp(readonly);
    await readonlyApp.ready();
    expect(
      (await readonlyApp.inject({ method: "GET", url: "/api/v1/carrier-costs/settlements" })).statusCode,
    ).toBe(200);
    expect(
      (
        await readonlyApp.inject({
          method: "PATCH",
          url: `/api/v1/carrier-costs/${costId}/settlement`,
          payload: { status: "APPROVED" },
        })
      ).statusCode,
    ).toBe(403);
    await readonlyApp.close();

    const noPermissionApp = makeApp(noPermissions);
    await noPermissionApp.ready();
    expect(
      (
        await noPermissionApp.inject({
          method: "GET",
          url: "/api/v1/carrier-costs/settlements",
        })
      ).statusCode,
    ).toBe(403);
    await noPermissionApp.close();

    expect((await updateSettlement(randomUUID(), "APPROVED")).statusCode).toBe(404);

    const foreignCost = await createCost({
      tenantId: otherTenantId,
      carrierId: carrierA,
      incurredOn: "2026-03-15",
    });
    expect((await updateSettlement(foreignCost, "APPROVED")).statusCode).toBe(404);
  });
});
