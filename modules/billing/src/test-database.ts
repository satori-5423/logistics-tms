import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Db,
  DomainEventInput,
  EventBus,
  ModuleContext,
  Principal,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

/**
 * Shared Postgres and HTTP helpers for billing integration tests.
 *
 * A session advisory lock serialises module migrations across test files;
 * tests isolate data with random tenants and clean up afterwards.
 */

const billingMigrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const platformMigrationsDir = fileURLToPath(
  new URL("../../platform/db/migrations", import.meta.url),
);
const databaseUrl =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 4 });
}

export async function prepareBillingDatabase(
  pool: pg.Pool,
  options: { includePlatform?: boolean } = {},
): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext('billing_test_migrations'))");
    try {
      const directories = options.includePlatform
        ? [billingMigrationsDir, platformMigrationsDir]
        : [billingMigrationsDir];
      for (const directory of directories) {
        const files = readdirSync(directory)
          .filter((name) => name.endsWith(".sql"))
          .sort();
        for (const file of files) {
          await client.query(readFileSync(join(directory, file), "utf8"));
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('billing_test_migrations'))");
    }
    return true;
  } catch (error) {
    console.warn(
      `billing integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

export type BillingTestTable =
  | "budget"
  | "carrier_cost"
  | "charge"
  | "cost_allocation_rule"
  | "credit_note"
  | "dispute"
  | "driver_expense"
  | "dunning_policy"
  | "fx_rate"
  | "index_rate"
  | "invoice"
  | "margin_daily"
  | "rate_card"
  | "statement"
  | "statement_schedule"
  | "surcharge_rule"
  | "tax_rate";

export async function deleteBillingTenantRows(
  pool: pg.Pool,
  table: BillingTestTable,
  tenantIds: string | readonly string[],
): Promise<void> {
  const ids = typeof tenantIds === "string" ? [tenantIds] : tenantIds;
  if (ids.length === 0) return;
  await pool.query(`delete from billing.${table} where tenant_id = any($1::uuid[])`, [ids]);
}

export interface BillingTestContextOptions {
  tenantId: string;
  clock?: () => Date;
  /** Capture published events into this array instead of using a no-op bus. */
  publishedEvents?: DomainEventInput[];
  /** Capture audit action names into this array. */
  auditActions?: string[];
  /** Extra or replacement ports (for example mdm, orders, reference, billing). */
  ports?: Record<string, unknown>;
}

export function createBillingTestContext(
  pool: pg.Pool,
  options: BillingTestContextOptions,
): ModuleContext {
  const events: EventBus = options.publishedEvents
    ? {
        publish: async (_db: Db, event: DomainEventInput) => {
          options.publishedEvents!.push(event);
        },
      }
    : { publish: async () => undefined };
  const audit = options.auditActions
    ? {
        record: async (input: { action: string }) => {
          options.auditActions!.push(input.action);
        },
      }
    : { record: async () => undefined };

  return {
    db: pool,
    events,
    clock: { now: options.clock ?? (() => new Date("2026-12-09T10:00:00.000Z")) },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl,
      jwtSecret: "test",
      defaultTenantId: options.tenantId,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing: new BillingService(pool, events),
      reference: { next: async () => 1 },
      audit,
      ...options.ports,
    },
  } as unknown as ModuleContext;
}

export function createBillingTestApp(
  pool: pg.Pool,
  principal: Principal,
  options: BillingTestContextOptions,
): FastifyInstance {
  const app = Fastify();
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
  registerBillingRoutes(app, createBillingTestContext(pool, options));
  return app;
}
