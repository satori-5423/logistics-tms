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
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
let app: FastifyInstance;
let rates: RateService;
const auditActions: string[] = [];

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
      `billing rate-card version tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-11T10:00:00.000Z") },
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

async function cardState(id: string): Promise<{ version: number; status: string; active: boolean }> {
  const { rows } = await pool.query<{ version: number; status: string; active: boolean }>(
    `select version, status, active from billing.rate_card where tenant_id = $1 and id = $2`,
    [tenantId, id],
  );
  return rows[0]!;
}

async function ruleCount(cardId: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    `select count(*)::int as count from billing.rate_rule where tenant_id = $1 and rate_card_id = $2`,
    [tenantId, cardId],
  );
  return rows[0]?.count ?? 0;
}

beforeAll(async () => {
  if (!databaseReady) return;
  rates = new RateService(new RateRepository(pool));
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.rate_card where tenant_id = $1", [tenantId]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("rate card versions and approval", () => {
  it("copies a card and its rules into a DRAFT version without touching history", async () => {
    const source = await rates.createCard(tenantId, {
      name: "Contract",
      customerId: customerA,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    });
    await rates.createRule(tenantId, {
      rateCardId: source.id,
      name: "Weight",
      basis: "WEIGHT",
      unitPrice: { amount: 1000, currency: "CNY" },
      minimumCharge: { amount: 0, currency: "CNY" },
    });
    await rates.createRule(tenantId, {
      rateCardId: source.id,
      name: "Flat",
      basis: "FLAT",
      unitPrice: { amount: 5000, currency: "CNY" },
      minimumCharge: { amount: 5000, currency: "CNY" },
    });
    const before = await pool.query(
      `select id, name, unit_price, minimum_charge, basis
         from billing.rate_rule where tenant_id = $1 and rate_card_id = $2 order by id`,
      [tenantId, source.id],
    );

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/rate-cards/${source.id}/versions`,
    });
    expect(response.statusCode).toBe(201);
    const copy = response.json() as { id: string };
    expect(copy.id).not.toBe(source.id);
    expect(await cardState(copy.id)).toEqual({ version: 2, status: "DRAFT", active: false });
    expect(await ruleCount(copy.id)).toBe(2);

    const after = await pool.query(
      `select id, name, unit_price, minimum_charge, basis
         from billing.rate_rule where tenant_id = $1 and rate_card_id = $2 order by id`,
      [tenantId, source.id],
    );
    expect(after.rows).toEqual(before.rows);
    expect(auditActions).toContain("rate_card.version");
  });

  it("submits, approves and activates, archiving the previous active card in scope", async () => {
    const source = await rates.createCard(tenantId, { name: "Source", customerId: customerA });
    const copy = await rates.createVersion(tenantId, source.id);
    expect(copy).not.toBeNull();
    const other = await rates.createCard(tenantId, { name: "Other", customerId: customerA });
    const crossScope = await rates.createCard(tenantId, { name: "Other customer", customerId: customerB });

    const submitted = await app.inject({
      method: "POST",
      url: `/api/v1/rate-cards/${copy!.id}/submit`,
    });
    expect(submitted.statusCode).toBe(200);
    expect((await cardState(copy!.id)).status).toBe("PENDING_APPROVAL");

    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/rate-cards/${copy!.id}/approve`,
    });
    expect(approved.statusCode).toBe(200);
    expect((await cardState(copy!.id)).status).toBe("APPROVED");

    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/rate-cards/${copy!.id}/activate`,
    });
    expect(activated.statusCode).toBe(200);
    expect(await cardState(copy!.id)).toEqual({ version: 2, status: "ACTIVE", active: true });
    expect((await cardState(source.id)).status).toBe("ARCHIVED");
    expect((await cardState(other.id)).status).toBe("ARCHIVED");
    expect((await cardState(crossScope.id)).status).toBe("ACTIVE");
    expect(auditActions).toEqual(
      expect.arrayContaining(["rate_card.submit", "rate_card.approve", "rate_card.activate"]),
    );
  });

  it("rejects invalid transitions and unknown cards", async () => {
    const active = await rates.createCard(tenantId, { name: "Active", customerId: customerA });
    const draft = await rates.createVersion(tenantId, active.id);

    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${active.id}/submit` })).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${active.id}/approve` })).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${active.id}/activate` })).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${draft!.id}/approve` })).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${draft!.id}/activate` })).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: "POST", url: `/api/v1/rate-cards/${randomUUID()}/submit` })).statusCode,
    ).toBe(404);
  });

  it("requires billing:write for version endpoints", async () => {
    const source = await rates.createCard(tenantId, { name: "Protected", customerId: customerA });
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const response = await viewerApp.inject({
      method: "POST",
      url: `/api/v1/rate-cards/${source.id}/versions`,
    });
    expect(response.statusCode).toBe(403);
    await viewerApp.close();
  });
});
