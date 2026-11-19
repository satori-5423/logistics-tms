import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const otherTenantId = randomUUID();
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
      `billing index rate tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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

interface IndexRateResponse {
  id: string;
  name: string;
  period: string;
  percentBp: number;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.index_rate where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("index rate routes", () => {
  it("creates and lists index periods", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 1000 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      name: "Fuel",
      period: "2026-12-01",
      percentBp: 1000,
    });

    const second = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-11-01", percentBp: 800 },
    });
    expect(second.statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: IndexRateResponse[] }).items;
    expect(items.map((item) => item.period)).toEqual(["2026-12-01", "2026-11-01"]);
  });

  it("rejects duplicates and invalid percentages", async () => {
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 1200 },
    });
    expect(duplicate.statusCode).toBe(409);

    for (const percentBp of [0, 10001]) {
      const invalid = await app.inject({
        method: "POST",
        url: "/api/v1/billing/index-rates",
        payload: { name: "Fuel", period: "2027-01-01", percentBp },
      });
      expect(invalid.statusCode).toBe(400);
    }

    const invalidDate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "not-a-date", percentBp: 1000 },
    });
    expect(invalidDate.statusCode).toBe(400);
  });

  it("requires billing:write and isolates tenants", async () => {
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const read = await viewerApp.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    expect(read.statusCode).toBe(200);
    const write = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2027-02-01", percentBp: 1000 },
    });
    expect(write.statusCode).toBe(403);
    await viewerApp.close();

    const otherApp = makeApp({ ...staff, tenantId: otherTenantId });
    await otherApp.ready();
    const otherCreated = await otherApp.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 900 },
    });
    expect(otherCreated.statusCode).toBe(201);
    await otherApp.close();

    const own = await app.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    const ownIds = (own.json() as { items: IndexRateResponse[] }).items.map((item) => item.id);
    expect(ownIds).not.toContain((otherCreated.json() as IndexRateResponse).id);
  });
});
