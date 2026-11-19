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
const customerId = randomUUID();
let app: FastifyInstance;

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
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
      `billing surcharge route tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-09T10:00:00.000Z") },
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
      audit: { record: async () => undefined },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.surcharge_rule where tenant_id = $1", [tenantId]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("surcharge rule routes", () => {
  it("creates, lists and archives rules", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: {
        customerId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 1000, currency: "USD" },
        validFrom: "2026-12-01",
        validTo: "2026-12-31",
        note: "Fuel surcharge",
      },
    });
    expect(created.statusCode).toBe(201);
    const rule = created.json() as {
      id: string;
      customerId: string;
      originCity: string;
      amount: { amount: number; currency: string };
      active: boolean;
      note: string;
    };
    expect(rule.customerId).toBe(customerId);
    expect(rule.originCity).toBe("Shanghai");
    expect(rule.amount).toEqual({ amount: 1000, currency: "USD" });
    expect(rule.active).toBe(true);

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/surcharge-rules" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toHaveLength(1);

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/surcharge-rules/${rule.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as { active: boolean }).active).toBe(false);

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/surcharge-rules/${randomUUID()}/archive`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("validates dates and amounts and requires billing:write", async () => {
    const badDates = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: {
        amount: { amount: 1000, currency: "CNY" },
        validFrom: "2026-12-31",
        validTo: "2026-12-01",
        note: "Bad dates",
      },
    });
    expect(badDates.statusCode).toBe(400);

    const badAmount = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 0, currency: "CNY" }, note: "Zero" },
    });
    expect(badAmount.statusCode).toBe(400);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 100, currency: "CNY" }, note: "Denied" },
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });

  it("validates fixed and percent rule combinations", async () => {
    const cases: Array<{ payload: Record<string, unknown>; status: number }> = [
      {
        payload: { amount: { amount: 100, currency: "CNY" }, percentBp: 500, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "FIXED", indexName: "Fuel", amount: { amount: 100, currency: "CNY" }, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", amount: { amount: 100, currency: "CNY" }, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", note: "Missing percent" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", percentBp: 500, indexName: "Fuel", note: "Both" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", percentBp: 0, note: "Zero" },
        status: 400,
      },
      {
        payload: { kind: "OTHER", amount: { amount: 100, currency: "CNY" }, note: "Unknown" },
        status: 400,
      },
    ];
    for (const entry of cases) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/billing/surcharge-rules",
        payload: entry.payload,
      });
      expect(response.statusCode, JSON.stringify(entry.payload)).toBe(entry.status);
    }

    const percent = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { kind: "PERCENT", percentBp: 1250, note: "Fuel percent" },
    });
    expect(percent.statusCode).toBe(201);
    expect(percent.json()).toMatchObject({
      kind: "PERCENT",
      amount: null,
      percentBp: 1250,
      indexName: null,
    });

    const indexed = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { kind: "PERCENT", indexName: "Fuel", note: "Fuel index" },
    });
    expect(indexed.statusCode).toBe(201);
    expect(indexed.json()).toMatchObject({
      kind: "PERCENT",
      amount: null,
      percentBp: null,
      indexName: "Fuel",
    });

    const fixed = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 700, currency: "CNY" }, note: "Fixed" },
    });
    expect(fixed.statusCode).toBe(201);
    expect(fixed.json()).toMatchObject({
      kind: "FIXED",
      amount: { amount: 700, currency: "CNY" },
      percentBp: null,
      indexName: null,
    });
  });
});
