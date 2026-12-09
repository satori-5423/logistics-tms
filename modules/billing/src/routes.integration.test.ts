import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("billing charge scoping", () => {
  const tenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;

  const customerPrincipal = (customerId: string | undefined): Principal => ({
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    ...(customerId ? { customerId } : {}),
  });

  const staffPrincipal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "finance",
    roles: ["finance"],
    permissions: ["billing:read", "billing:write"],
  };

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
    await pool.query(`delete from billing.charge where tenant_id = $1`, [tenantId]);
  });

  async function buildApp(as: Principal): Promise<void> {
    principal = as;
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
      ports: { billing: new BillingService(pool, { publish: async () => undefined }) },
    } as unknown as ModuleContext;
    registerBillingRoutes(app, ctx);
    await app.ready();
  }

  async function insertCharge(customerId: string | null, amount: number): Promise<void> {
    await pool.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency)
       values ($1, $2, $3, $4, null, $5, $6, 'CNY')`,
      [randomUUID(), tenantId, customerId, randomUUID(), `charge-${amount}`, amount],
    );
  }

  it("returns only the bound customer's charges", async () => {
    await insertCharge(customerA, 1000);
    await insertCharge(customerB, 2000);
    await insertCharge(null, 3000);

    await buildApp(customerPrincipal(customerA));
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ customerId: string; amount: { amount: number } }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.customerId).toBe(customerA);
    expect(body.items[0]?.amount.amount).toBe(1000);
  });

  it("rejects an unbound customer account", async () => {
    await buildApp(customerPrincipal(undefined));
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(403);
  });

  it("keeps the full tenant view for staff with billing:read", async () => {
    await insertCharge(customerA, 1000);
    await insertCharge(customerB, 2000);
    await insertCharge(null, 3000);

    await buildApp(staffPrincipal);
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: unknown[] };
    expect(body.items).toHaveLength(3);
  });
});
