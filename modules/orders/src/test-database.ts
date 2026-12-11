import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import type { AppConfig, Db, ModuleContext, Ports, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

/**
 * Shared Postgres and Fastify helpers for orders tests.
 *
 * CI runs the test suite before db:migrate, so each test file applies module
 * migrations itself under a session advisory lock. Tests isolate with random
 * tenants and clean up via deleteTenantData.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
export const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 8 });
}

export async function prepareOrdersDatabase(pool: pg.Pool): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext('orders_test_migrations'))");
    try {
      const files = readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();
      for (const file of files) {
        await client.query(readFileSync(join(migrationsDir, file), "utf8"));
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('orders_test_migrations'))");
    }
    return true;
  } catch (error) {
    console.warn(`orders integration tests skipped: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    client?.release();
  }
}

export async function deleteTenantData(pool: pg.Pool, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  await pool.query(`delete from orders.idempotency where tenant_id = any($1::uuid[])`, [tenantIds]);
  await pool.query(`delete from orders.order_template where tenant_id = any($1::uuid[])`, [tenantIds]);
  await pool.query(`delete from orders.sales_order where tenant_id = any($1::uuid[])`, [tenantIds]);
}

export function createTestConfig(defaultTenantId: string): AppConfig {
  return {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test",
    defaultTenantId,
    defaultTenantSlug: "test",
    corsOrigins: [],
    publicTrackingEnabled: true,
  };
}

export interface TestContextOptions {
  db: Db;
  defaultTenantId: string;
  ports: object;
  events?: ModuleContext["events"];
  clock?: ModuleContext["clock"];
  config?: Partial<AppConfig>;
}

export function createTestContext(options: TestContextOptions): ModuleContext {
  return {
    db: options.db,
    events: options.events ?? { publish: async () => undefined },
    clock: options.clock ?? { now: () => new Date() },
    config: { ...createTestConfig(options.defaultTenantId), ...options.config },
    ports: options.ports as Ports,
  };
}

export type OrdersTestApp = FastifyInstance & {
  setPrincipal(principal: Principal | null): void;
};

export async function createOrdersTestApp(
  ctx: ModuleContext,
  initialPrincipal: Principal,
): Promise<OrdersTestApp> {
  let principal: Principal | null = initialPrincipal;
  const app = Fastify() as unknown as OrdersTestApp;
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    request.principal = principal;
  });
  app.setErrorHandler((rawError, _request, reply) => {
    if (rawError instanceof AppError) {
      reply.status(rawError.status).send({
        error: { code: rawError.code, message: rawError.message, details: rawError.details },
      });
      return;
    }
    const error = rawError as Error & { statusCode?: number };
    const status = error.statusCode ?? 500;
    reply.status(status).send({
      error: {
        code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL",
        message: error instanceof Error ? error.message : "unknown error",
      },
    });
  });
  app.setPrincipal = (next: Principal | null) => {
    principal = next;
  };
  registerOrderRoutes(app, ctx);
  await app.ready();
  return app;
}
