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
const auditActions: string[] = [];

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const reader: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "viewer",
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
      `billing tax tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-31T10:00:00.000Z") },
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

interface TaxRateResponse {
  id: string;
  name: string;
  country: string | null;
  region: string | null;
  rateBp: number;
  inclusive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
}

async function createRate(payload: Record<string, unknown>): Promise<TaxRateResponse> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/billing/tax-rates",
    payload,
  });
  expect(response.statusCode).toBe(201);
  return response.json() as TaxRateResponse;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.tax_rate where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing tax rates", () => {
  it("creates, lists and normalizes tax rates", async () => {
    const global = await createRate({
      name: "Global",
      rateBp: 1000,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });
    expect(global.country).toBeNull();
    expect(auditActions).toContain("tax_rate.create");

    const country = await createRate({
      name: "China",
      country: "cn",
      rateBp: 1300,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });
    expect(country.country).toBe("CN");

    const regional = await createRate({
      name: "China CA",
      country: "CN",
      region: "ca",
      rateBp: 2500,
      inclusive: true,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    });
    expect(regional.region).toBe("CA");

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/tax-rates" });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: TaxRateResponse[] }).items;
    expect(items).toHaveLength(3);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax-rates",
      payload: {
        name: "China",
        rateBp: 500,
        inclusive: false,
        effectiveFrom: "2026-01-01",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const badRate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax-rates",
      payload: {
        name: "Too high",
        rateBp: 10001,
        inclusive: false,
        effectiveFrom: "2026-01-01",
      },
    });
    expect(badRate.statusCode).toBe(400);

    const badWindow = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax-rates",
      payload: {
        name: "Bad window",
        rateBp: 500,
        inclusive: false,
        effectiveFrom: "2026-12-31",
        effectiveTo: "2026-01-01",
      },
    });
    expect(badWindow.statusCode).toBe(400);
  });

  it("updates, validates and archives a tax rate", async () => {
    const editable = await createRate({
      name: "Editable",
      rateBp: 500,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${editable.id}`,
      payload: { rateBp: 600, inclusive: true, effectiveTo: null },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ rateBp: 600, inclusive: true, effectiveTo: null });
    expect(auditActions).toContain("tax_rate.update");

    const invalidWindow = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${editable.id}`,
      payload: { effectiveFrom: "2026-12-31", effectiveTo: "2026-01-01" },
    });
    expect(invalidWindow.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${editable.id}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${editable.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as TaxRateResponse).active).toBe(false);
    expect(auditActions).toContain("tax_rate.archive");

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${randomUUID()}`,
      payload: { rateBp: 500 },
    });
    expect(missing.statusCode).toBe(404);

    const missingArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/tax-rates/${randomUUID()}/archive`,
    });
    expect(missingArchive.statusCode).toBe(404);
  });

  it("previews exclusive, inclusive and specific rates", async () => {
    const regionalExclusive = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: {
        amount: 12500,
        currency: "cny",
        country: "cn",
        region: "ca",
        asOf: "2026-06-01",
      },
    });
    expect(regionalExclusive.statusCode).toBe(200);
    expect(regionalExclusive.json()).toEqual({
      taxRateId: expect.any(String),
      currency: "CNY",
      rateBp: 2500,
      inclusive: true,
      amount: 12500,
      taxAmount: 2500,
      netAmount: 10000,
      grossAmount: 12500,
    });

    const country = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 10000, currency: "CNY", country: "CN", asOf: "2026-06-01" },
    });
    expect(country.statusCode).toBe(200);
    expect(country.json()).toMatchObject({
      rateBp: 1300,
      inclusive: false,
      taxAmount: 1300,
      netAmount: 10000,
      grossAmount: 11300,
    });

    const global = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 55, currency: "USD", country: "JP", asOf: "2026-06-01" },
    });
    expect(global.statusCode).toBe(200);
    expect(global.json()).toMatchObject({
      rateBp: 1000,
      taxAmount: 6,
      grossAmount: 61,
    });

    const ratesList = await app.inject({ method: "GET", url: "/api/v1/billing/tax-rates" });
    const globalRate = (ratesList.json() as { items: TaxRateResponse[] }).items.find(
      (rate) => rate.name === "Global",
    )!;
    const byId = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: {
        amount: 100,
        currency: "CNY",
        taxRateId: globalRate.id,
        asOf: "2026-06-01",
      },
    });
    expect(byId.statusCode).toBe(200);
    expect(byId.json()).toMatchObject({ rateBp: 1000, taxAmount: 10, grossAmount: 110 });
  });

  it("returns 422 when no rate matches and validates input", async () => {
    const beforeWindow = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 100, currency: "CNY", asOf: "2025-01-01" },
    });
    expect(beforeWindow.statusCode).toBe(422);

    const unknownId = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 100, currency: "CNY", taxRateId: randomUUID(), asOf: "2026-06-01" },
    });
    expect(unknownId.statusCode).toBe(422);

    const negative = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: -1, currency: "CNY", asOf: "2026-06-01" },
    });
    expect(negative.statusCode).toBe(400);

    const longCurrency = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 100, currency: "CNYX", asOf: "2026-06-01" },
    });
    expect(longCurrency.statusCode).toBe(400);
  });

  it("isolates tenants and requires billing permissions", async () => {
    const created = await createRate({
      name: "Scoped",
      rateBp: 700,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });

    const otherApp = makeApp({ ...staff, tenantId: otherTenantId });
    await otherApp.ready();
    const otherRate = await otherApp.inject({
      method: "POST",
      url: "/api/v1/billing/tax-rates",
      payload: {
        name: "Scoped",
        rateBp: 900,
        inclusive: false,
        effectiveFrom: "2026-01-01",
      },
    });
    expect(otherRate.statusCode).toBe(201);

    const crossTenant = await app.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: {
        amount: 100,
        currency: "CNY",
        taxRateId: (otherRate.json() as TaxRateResponse).id,
        asOf: "2026-06-01",
      },
    });
    expect(crossTenant.statusCode).toBe(422);

    const ownList = await app.inject({ method: "GET", url: "/api/v1/billing/tax-rates" });
    const ownIds = (ownList.json() as { items: TaxRateResponse[] }).items.map((rate) => rate.id);
    expect(ownIds).toContain(created.id);
    expect(ownIds).not.toContain((otherRate.json() as TaxRateResponse).id);
    await otherApp.close();

    const readerApp = makeApp(reader);
    await readerApp.ready();
    const readAllowed = await readerApp.inject({
      method: "GET",
      url: "/api/v1/billing/tax-rates",
    });
    expect(readAllowed.statusCode).toBe(200);
    const writeForbidden = await readerApp.inject({
      method: "POST",
      url: "/api/v1/billing/tax-rates",
      payload: { name: "Nope", rateBp: 100, inclusive: false, effectiveFrom: "2026-01-01" },
    });
    expect(writeForbidden.statusCode).toBe(403);
    await readerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    const forbidden = await outsiderApp.inject({
      method: "POST",
      url: "/api/v1/billing/tax/preview",
      payload: { amount: 100, currency: "CNY", asOf: "2026-06-01" },
    });
    expect(forbidden.statusCode).toBe(403);
    await outsiderApp.close();
  });
});
