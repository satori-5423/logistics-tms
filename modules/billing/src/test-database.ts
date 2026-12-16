import { applyTestMigrations, createTestPool as createSharedTestPool, installTestPrincipal, installTestErrorHandler } from "@logistics/module-platform/testing";
import { fileURLToPath } from "node:url";
import type {
  Db,
  DomainEventInput,
  EventBus,
  ModuleContext,
  Principal,
} from "@logistics/contracts";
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
  return createSharedTestPool(databaseUrl, 4);
}

export async function prepareBillingDatabase(
  pool: pg.Pool,
  options: { includePlatform?: boolean } = {},
): Promise<boolean> {
  return applyTestMigrations(pool, {
    directories: options.includePlatform
      ? [billingMigrationsDir, platformMigrationsDir]
      : [billingMigrationsDir],
    lockKey: "billing_test_migrations",
    warnPrefix: "billing",
  });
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
  installTestPrincipal(app, () => principal);
  installTestErrorHandler(app);
  registerBillingRoutes(app, createBillingTestContext(pool, options));
  return app;
}
