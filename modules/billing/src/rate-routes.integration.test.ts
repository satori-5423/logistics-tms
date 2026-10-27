import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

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
      `billing rate-route integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.rate_card where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing rate-card routes", () => {
  let app: FastifyInstance;
  const tenantId = newTenant();
  const customerId = randomUUID();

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
    username: "viewer",
    roles: [],
    permissions: [],
  };

  async function buildApp(principal: Principal): Promise<void> {
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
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
        audit: { record: async () => undefined },
      },
    } as unknown as ModuleContext;
    registerBillingRoutes(app, ctx);
    await app.ready();
  }

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from billing.rate_card where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.charge where tenant_id = $1`, [tenantId]);
  });

  async function createCard(): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/rate-cards",
      payload: { name: "Contract", customerId },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  async function createRule(rateCardId: string): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/rate-rules",
      payload: {
        rateCardId,
        name: "Shanghai to Beijing",
        basis: "WEIGHT",
        unitPrice: { amount: 1500, currency: "CNY" },
        minimumCharge: { amount: 5000, currency: "CNY" },
        originCity: "Shanghai",
        destinationCity: "Beijing",
      },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  it("creates and lists rate cards and rules", async () => {
    await buildApp(staff);
    const cardId = await createCard();
    const ruleId = await createRule(cardId);

    const cards = await app.inject({ method: "GET", url: "/api/v1/rate-cards" });
    expect(cards.statusCode).toBe(200);
    const cardItems = (cards.json() as { items: Array<{ id: string; name: string }> }).items;
    expect(cardItems).toHaveLength(1);
    expect(cardItems[0]?.id).toBe(cardId);

    const rules = await app.inject({ method: "GET", url: `/api/v1/rate-cards/${cardId}/rules` });
    expect(rules.statusCode).toBe(200);
    const ruleItems = (rules.json() as { items: Array<{ id: string; basis: string }> }).items;
    expect(ruleItems).toHaveLength(1);
    expect(ruleItems[0]?.id).toBe(ruleId);
    expect(ruleItems[0]?.basis).toBe("WEIGHT");
  });

  it("quotes freight and applies the minimum charge", async () => {
    await buildApp(staff);
    const cardId = await createCard();
    await createRule(cardId);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/quote",
      payload: {
        customerId,
        originCity: "shanghai",
        destinationCity: "Beijing",
        weightKg: 2,
      },
    });
    expect(response.statusCode).toBe(200);
    const quote = response.json() as {
      rateCardId: string;
      amount: { amount: number; currency: string };
      computedAmount: { amount: number; currency: string };
      minimumApplied: boolean;
    };
    expect(quote.rateCardId).toBe(cardId);
    expect(quote.computedAmount).toEqual({ amount: 3000, currency: "CNY" });
    expect(quote.amount).toEqual({ amount: 5000, currency: "CNY" });
    expect(quote.minimumApplied).toBe(true);
  });

  it("returns 422 when no rule matches", async () => {
    await buildApp(staff);
    const cardId = await createCard();
    await createRule(cardId);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/quote",
      payload: { customerId: randomUUID(), weightKg: 1 },
    });
    expect(response.statusCode).toBe(422);
  });

  it("updates cards and rules", async () => {
    await buildApp(staff);
    const cardId = await createCard();
    const ruleId = await createRule(cardId);

    const cardResponse = await app.inject({
      method: "PATCH",
      url: `/api/v1/rate-cards/${cardId}`,
      payload: { name: "Renamed", active: false },
    });
    expect(cardResponse.statusCode).toBe(200);
    expect((cardResponse.json() as { name: string }).name).toBe("Renamed");

    const ruleResponse = await app.inject({
      method: "PATCH",
      url: `/api/v1/rate-rules/${ruleId}`,
      payload: { unitPrice: { amount: 2000, currency: "CNY" } },
    });
    expect(ruleResponse.statusCode).toBe(200);
    const rule = ruleResponse.json() as { unitPrice: { amount: number }; minimumCharge: { amount: number } };
    expect(rule.unitPrice.amount).toBe(2000);
    expect(rule.minimumCharge.amount).toBe(5000);
  });

  it("rejects callers without billing permissions", async () => {
    await buildApp(viewer);
    const cards = await app.inject({ method: "GET", url: "/api/v1/rate-cards" });
    expect(cards.statusCode).toBe(403);
    const quote = await app.inject({
      method: "POST",
      url: "/api/v1/charges/quote",
      payload: { customerId },
    });
    expect(quote.statusCode).toBe(403);
  });
});
