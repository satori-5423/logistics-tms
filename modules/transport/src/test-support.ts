import { applyTestMigrations, createTestPool as createSharedTestPool, installTestPrincipal, installTestErrorHandler } from "@logistics/module-platform/testing";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import pg from "pg";
import { describe } from "vitest";
import type { FilePort, ModuleContext, Ports, Principal, StoredFile, TransportPort } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

/**
 * Shared Postgres and Fastify helpers for transport integration tests.
 *
 * The suite runs before `db:migrate` in CI, so every file prepares the module
 * schema itself. A session advisory lock serialises that across test files.
 * Tests isolate by random tenant and clean up through
 * `deleteTransportTenantData`.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

export const databaseUrl = process.env["DATABASE_URL"] ?? "";
export const describeWithDb = databaseUrl ? describe : describe.skip;

export function createTestPool(): pg.Pool {
  return createSharedTestPool(databaseUrl, 8);
}

/** Applies every transport migration once per call, serialised by a lock. */
export async function prepareTransportDatabase(pool: pg.Pool): Promise<void> {
  await applyTestMigrations(pool, {
    directories: [migrationsDir],
    lockKey: "transport_test_migrations",
  });
}

const TENANT_TABLES = [
  "customs_document",
  "pickup_proof",
  "pickup_code",
  "waybill_stop",
  "delivery_window",
  "carrier_policy",
  "waybill",
] as const;

/** Removes every row the module owns for one or more tenants. */
export async function deleteTransportTenantData(pool: pg.Pool, tenantIds: string | string[]): Promise<void> {
  const ids = Array.isArray(tenantIds) ? tenantIds : [tenantIds];
  if (ids.length === 0) return;
  for (const table of TENANT_TABLES) {
    await pool.query(`delete from transport.${table} where tenant_id = any($1::uuid[])`, [ids]);
  }
}

/**
 * Transport port fake for nested routes: it only resolves a waybill inside the
 * caller's tenant, without the carrier selection logic of the real service.
 */
export function createWaybillLookup(pool: pg.Pool): TransportPort {
  return {
    getByWaybillNo: async (tenantId: string, waybillNo: string) => {
      const { rows } = await pool.query(
        `select id from transport.waybill where tenant_id = $1 and waybill_no = $2`,
        [tenantId, waybillNo],
      );
      return rows[0] ? ({ waybillNo } as never) : null;
    },
  } as unknown as TransportPort;
}

export interface TransportTestAppOptions {
  pool: pg.Pool;
  /** Principal resolved per request; return null to simulate an anonymous caller. */
  getPrincipal: () => Principal | null;
  /** Port overrides; the rest get inert defaults. */
  ports?: Partial<Ports>;
}

/**
 * Standard Fastify app for transport routes: principal injection, ApiError
 * mapping and the module routes registered with the supplied ports.
 */
export async function createTransportTestApp(options: TransportTestAppOptions): Promise<FastifyInstance> {
  const app = Fastify();
  installTestPrincipal(app, () => options.getPrincipal());
  installTestErrorHandler(app);

  registerTransportRoutes(app, {
    db: options.pool,
    events: { publish: async () => undefined },
    ports: {
      transport: {},
      tracking: { appendEvent: async () => ({}), listEvents: async () => [] },
      mdm: {},
      files: {},
      audit: { record: async () => undefined },
      ...options.ports,
    },
  } as unknown as ModuleContext);
  await app.ready();
  return app;
}

export interface WaybillSeed {
  waybillNo?: string;
  customerId?: string;
  status?: string;
  createdAt?: string;
  driverUserId?: string | null;
  carrierId?: string;
  carrierName?: string;
  originCity?: string;
  destinationCity?: string;
}

/** Inserts a transport waybill row with the columns tests usually vary. */
export async function insertWaybillRow(
  pool: Pool,
  tenantId: string,
  seed: WaybillSeed = {},
): Promise<{ id: string; waybillNo: string }> {
  const id = randomUUID();
  const waybillNo = seed.waybillNo ?? `WB-T-${randomUUID().slice(0, 12)}`;
  await pool.query(
    `insert into transport.waybill
       (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
        status, origin_city, destination_city, estimated_delivery, driver_user_id,
        selection_strategy, selection_reason, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, null, $11, 'CALLER', 'test', coalesce($12::timestamptz, now()))`,
    [
      id,
      tenantId,
      waybillNo,
      randomUUID(),
      seed.customerId ?? randomUUID(),
      seed.carrierId ?? randomUUID(),
      seed.carrierName ?? "Carrier",
      seed.status ?? "CREATED",
      seed.originCity ?? "Shanghai",
      seed.destinationCity ?? "Ningbo",
      seed.driverUserId ?? null,
      seed.createdAt ?? null,
    ],
  );
  return { id, waybillNo };
}

export interface TestFileEntry {
  tenantId: string;
  file: StoredFile;
}

export interface TestFileStore {
  files: Map<string, TestFileEntry>;
  port: FilePort;
}

/** In-memory FilePort scoped by tenant; tests never write files through it. */
export function createTestFileStore(): TestFileStore {
  const files = new Map<string, TestFileEntry>();
  const port: FilePort = {
    save: async () => {
      throw new Error("tests must not save files");
    },
    get: async (tenantId, fileId) => {
      const entry = files.get(fileId);
      return entry && entry.tenantId === tenantId ? entry.file : null;
    },
  };
  return { files, port };
}

export function registerTestFile(
  store: TestFileStore,
  tenantId: string,
  meta: { filename?: string; contentType?: string; sizeBytes?: number } = {},
): string {
  const fileId = randomUUID();
  store.files.set(fileId, {
    tenantId,
    file: {
      meta: {
        id: fileId,
        filename: meta.filename ?? "upload.bin",
        contentType: meta.contentType ?? "application/octet-stream",
        sizeBytes: meta.sizeBytes ?? 12,
        createdAt: new Date().toISOString(),
      },
      data: new Uint8Array([1, 2, 3]),
    },
  });
  return fileId;
}
