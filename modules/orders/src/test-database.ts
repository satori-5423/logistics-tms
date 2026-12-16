import { applyTestMigrations, createTestPool as createSharedTestPool, installTestPrincipal, installTestErrorHandler } from "@logistics/module-platform/testing";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import type { AppConfig, Db, ModuleContext, Ports, Principal } from "@logistics/contracts";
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
  return createSharedTestPool(databaseUrl, 8);
}

export async function prepareOrdersDatabase(pool: pg.Pool): Promise<boolean> {
  return applyTestMigrations(pool, {
    directories: [migrationsDir],
    lockKey: "orders_test_migrations",
    warnPrefix: "orders",
  });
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
  installTestPrincipal(app, () => principal);
  installTestErrorHandler(app);
  app.setPrincipal = (next: Principal | null) => {
    principal = next;
  };
  registerOrderRoutes(app, ctx);
  await app.ready();
  return app;
}
