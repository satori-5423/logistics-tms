import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { describe } from "vitest";
import type {
  AppConfig,
  AuditPort,
  Clock,
  EventBus,
  FilePort,
  ModuleContext,
  OrdersPort,
  Ports,
  Principal,
  TransportPort,
  Waybill,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { TrackingService } from "./tracking-service.ts";
import { registerTrackingRoutes } from "./routes.ts";

/**
 * Shared Postgres and HTTP harness for tracking integration tests.
 *
 * Each suite applies the module migrations itself, serialised across parallel
 * test files by a session advisory lock. Tests isolate by random tenant and
 * clean up every tracking table for those tenants.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
export const databaseUrl = process.env["DATABASE_URL"] ?? "";
export const describeWithDb = databaseUrl ? describe : describe.skip;

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl });
}

export async function prepareTrackingDatabase(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('tracking_test_migrations'))");
    try {
      const files = readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();
      for (const file of files) {
        await client.query(readFileSync(join(migrationsDir, file), "utf8"));
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('tracking_test_migrations'))");
    }
  } finally {
    client.release();
  }
}

const TENANT_TABLES = [
  "claim",
  "exception_action",
  "exception",
  "pod",
  "pod_policy",
  "geofence_event",
  "geofence",
  "delivery_attempt",
  "temperature_reading",
  "temperature_policy",
  "event",
] as const;

export async function deleteTrackingTenantData(pool: pg.Pool, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  const ids = [tenantIds];
  for (const table of TENANT_TABLES) {
    await pool.query(`delete from tracking.${table} where tenant_id = any($1::uuid[])`, ids);
  }
}

export function testConfig(tenantId: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test",
    defaultTenantId: tenantId,
    defaultTenantSlug: "test",
    corsOrigins: [],
    publicTrackingEnabled: true,
    ...overrides,
  };
}

export function sampleWaybill(tenantId: string, waybillNo: string, overrides: Partial<Waybill> = {}): Waybill {
  return {
    id: randomUUID(),
    tenantId,
    waybillNo,
    orderId: randomUUID(),
    customerId: randomUUID(),
    carrierId: randomUUID(),
    carrierName: "demo carrier",
    status: "IN_TRANSIT",
    originCity: "Shanghai",
    destinationCity: "Osaka",
    estimatedDelivery: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

export function waybillKey(tenantId: string, waybillNo: string): string {
  return `${tenantId}:${waybillNo}`;
}

export interface FakeTransportOptions {
  getDriverUserId?: (tenantId: string, waybillNo: string) => Promise<string | null>;
}

/** Map backed TransportPort covering the calls tracking routes make. */
export function createFakeTransport(
  waybills: Map<string, Waybill>,
  options: FakeTransportOptions = {},
): TransportPort {
  return {
    getByWaybillNo: async (tenantId, waybillNo) => waybills.get(waybillKey(tenantId, waybillNo)) ?? null,
    getByWaybillNoAnyTenant: async (waybillNo) =>
      [...waybills.values()].find((waybill) => waybill.waybillNo === waybillNo) ?? null,
    updateStatus: async (tenantId, waybillNo, status) => {
      const waybill = waybills.get(waybillKey(tenantId, waybillNo));
      if (waybill) waybill.status = status;
    },
    createWaybill: async () => {
      throw new AppError("INTERNAL", "not used in tracking tests");
    },
    ...(options.getDriverUserId ? { getDriverUserId: options.getDriverUserId } : {}),
  };
}

const noopEvents: EventBus = { publish: async () => undefined };
const defaultClock: Clock = { now: () => new Date() };
const noopAudit: AuditPort = { record: async () => undefined };
const unusableFiles: FilePort = {
  save: async () => {
    throw new AppError("INTERNAL", "files port is not configured in this test");
  },
  get: async () => null,
};

export interface TrackingTestContextOptions {
  pool: pg.Pool;
  tenantId: string;
  transport?: TransportPort;
  tracking?: TrackingService;
  files?: FilePort;
  orders?: OrdersPort;
  audit?: AuditPort;
  clock?: Clock;
  events?: EventBus;
}

export function createTrackingContext(options: TrackingTestContextOptions): ModuleContext {
  const clock = options.clock ?? defaultClock;
  const events = options.events ?? noopEvents;
  const transport = options.transport ?? ({} as TransportPort);
  const ports = {
    transport,
    tracking: options.tracking ?? new TrackingService(options.pool, transport, events, clock),
    files: options.files ?? unusableFiles,
    audit: options.audit ?? noopAudit,
    ...(options.orders ? { orders: options.orders } : {}),
  } as unknown as Ports;
  return {
    db: options.pool,
    events,
    clock,
    config: testConfig(options.tenantId),
    ports,
  } as unknown as ModuleContext;
}

export interface TrackingTestAppOptions {
  ctx: ModuleContext;
  getPrincipal: () => Principal | null;
  /** Register the multipart plugin for POD upload routes. */
  multipart?: boolean;
}

export async function createTrackingTestApp(options: TrackingTestAppOptions): Promise<FastifyInstance> {
  const app = Fastify();
  if (options.multipart) {
    await app.register(multipart, { limits: { fileSize: 1024 * 1024, files: 1 } });
  }
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    request.principal = options.getPrincipal();
  });
  app.setErrorHandler((rawError, _request, reply) => {
    if (rawError instanceof AppError) {
      reply.status(rawError.status).send({ error: { code: rawError.code, message: rawError.message } });
      return;
    }
    const error = rawError as Error & { statusCode?: number };
    reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
  });
  registerTrackingRoutes(app, options.ctx);
  await app.ready();
  return app;
}

export function multipartBody(
  filename: string,
  contentType: string,
  data: string,
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = "tracking-test-boundary";
  const payload = Buffer.from(
    [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      `Content-Type: ${contentType}`,
      "",
      data,
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  );
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

export interface AuditCapture {
  entries: Array<Record<string, unknown>>;
  port: AuditPort;
}

export function createAuditCapture(): AuditCapture {
  const entries: Array<Record<string, unknown>> = [];
  return {
    entries,
    port: {
      record: async (input) => {
        entries.push(input as unknown as Record<string, unknown>);
      },
    },
  };
}
