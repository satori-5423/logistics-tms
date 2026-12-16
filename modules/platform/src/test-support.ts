import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { describe } from "vitest";
import type { AppConfig, Db, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type { PlatformService, UserRow } from "./service.ts";

/**
 * Shared Postgres and Fastify helpers for platform integration tests.
 *
 * Each file applies module migrations once behind a session advisory lock,
 * isolates data with random tenants and cleans those tenants up afterwards.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
export const databaseUrl = process.env["DATABASE_URL"] ?? "";
export const describeWithDb = databaseUrl ? describe : describe.skip;

export const TEST_JWT_SECRET = "test-only-secret-0123456789abcdef0123456789abcdef";

export function createTestPool(): Pool {
  return new Pool({ connectionString: databaseUrl });
}

export async function preparePlatformDatabase(
  pool: Pool,
  extraMigrationDirs: string[] = [],
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('platform_test_migrations'))");
    try {
      for (const directory of [migrationsDir, ...extraMigrationDirs]) {
        const files = readdirSync(directory)
          .filter((name) => name.endsWith(".sql"))
          .sort();
        for (const file of files) {
          await client.query(readFileSync(join(directory, file), "utf8"));
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('platform_test_migrations'))");
    }
  } finally {
    client.release();
  }
}

export function createTestConfig(
  overrides: Partial<AppConfig> & Pick<AppConfig, "defaultTenantId" | "defaultTenantSlug">,
): AppConfig {
  return {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: TEST_JWT_SECRET,
    corsOrigins: [],
    publicTrackingEnabled: false,
    ...overrides,
  };
}

export function createTestContext(options: {
  db: Db;
  config: AppConfig;
  ports?: Record<string, unknown>;
  clock?: { now: () => Date };
}): ModuleContext {
  return {
    db: options.db,
    config: options.config,
    events: { publish: async () => undefined },
    clock: options.clock ?? { now: () => new Date() },
    ports: {
      mdm: { getCustomer: async () => null },
      audit: { record: async () => undefined },
      ...options.ports,
    },
  } as unknown as ModuleContext;
}

export function createTestApp(options: { service?: PlatformService } = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  if (options.service) {
    const service = options.service;
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      request.principal = await service.authenticate(header.slice("Bearer ".length));
    });
  }
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      reply.code(error.status).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
      return;
    }
    reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
  });
  return app;
}

export async function issueTestToken(
  service: PlatformService,
  user: Pick<UserRow, "id" | "tenant_id" | "roles">,
): Promise<string> {
  const session = await service.issueSession({
    id: user.id,
    tenantId: user.tenant_id,
    roles: user.roles,
  });
  return session.token;
}

export function authHeader(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

export async function cleanupPlatformTenants(pool: Pool, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  await pool.query(`delete from platform.notification where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.file_object where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.tenant_quota where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.api_key where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.feature_flag where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.outbox where tenant_id = any($1::uuid[])`, [tenantIds]);
  await pool.query(`delete from platform.user_invite where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.dispatch_message where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.support_ticket_message where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.support_ticket where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.retention_policy where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.tenant_deletion_request where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.audit_log where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.app_user where tenant_id = any($1::uuid[])`, [
    tenantIds,
  ]);
  await pool.query(`delete from platform.tenant where id = any($1::uuid[])`, [tenantIds]);
}
