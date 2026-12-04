import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import type { AppConfig, Db, ModuleContext, Ports, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOutboundRoutes } from "./routes.ts";

/**
 * Shared Postgres and Fastify helpers for outbound tests.
 *
 * CI runs the test suite before db:migrate, so each file applies the module
 * migrations under a session advisory lock. Tests isolate with random tenants
 * and clean up via deleteTenantData.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
export const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 4 });
}

export async function prepareOutboundDatabase(pool: pg.Pool): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext('outbound_test_migrations'))");
    try {
      const files = readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();
      for (const file of files) {
        await client.query(readFileSync(join(migrationsDir, file), "utf8"));
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('outbound_test_migrations'))");
    }
    return true;
  } catch (error) {
    console.warn(`outbound integration tests skipped: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    client?.release();
  }
}

export async function deleteTenantData(pool: pg.Pool, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  await pool.query(`delete from outbound.pick_wave where tenant_id = any($1::uuid[])`, [tenantIds]);
  await pool.query(`delete from outbound.shipment where tenant_id = any($1::uuid[])`, [tenantIds]);
}

export function createTestConfig(defaultTenantId: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-secret",
    defaultTenantId,
    defaultTenantSlug: "demo",
    corsOrigins: [],
    publicTrackingEnabled: false,
    ...overrides,
  };
}

export interface TestContextOptions {
  db?: Db;
  defaultTenantId: string;
  ports: object;
  events?: ModuleContext["events"];
  clock?: ModuleContext["clock"];
  config?: Partial<AppConfig>;
}

export function createTestContext(options: TestContextOptions): ModuleContext {
  return {
    db: options.db ?? ({} as Db),
    events: options.events ?? { publish: async () => undefined },
    clock: options.clock ?? { now: () => new Date("2026-12-09T00:00:00.000Z") },
    config: createTestConfig(options.defaultTenantId, options.config),
    ports: options.ports as Ports,
  };
}

export type OutboundTestApp = FastifyInstance & {
  setPrincipal(principal: Principal | null): void;
};

export async function createOutboundTestApp(
  ctx: ModuleContext,
  initialPrincipal: Principal | null,
): Promise<OutboundTestApp> {
  let principal = initialPrincipal;
  const app = Fastify({ logger: false }) as unknown as OutboundTestApp;
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    request.principal = principal;
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      reply.status(error.status).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
      return;
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    const message = error instanceof Error ? error.message : "unknown error";
    reply.status(status).send({
      error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message },
    });
  });
  app.setPrincipal = (next: Principal | null) => {
    principal = next;
  };
  registerOutboundRoutes(app, ctx);
  await app.ready();
  return app;
}
