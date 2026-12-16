import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool, type PoolClient } from "pg";
import type { AuditPort, ModuleContext, Ports, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerMdmRoutes } from "./routes.ts";

export type AuditRecord = Parameters<AuditPort["record"]>[0];
export const databaseUrl = process.env["DATABASE_URL"] ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";
export const mdmMigrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

export function createTestPool(): Pool {
  return new Pool({ connectionString: databaseUrl, max: 4 });
}

export async function prepareMdmDatabase(pool: Pool): Promise<boolean> {
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext('mdm_test_migrations'))");
    try {
      const files = readdirSync(mdmMigrationsDir).filter((name) => name.endsWith(".sql")).sort();
      for (const file of files) await client.query(readFileSync(join(mdmMigrationsDir, file), "utf8"));
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('mdm_test_migrations'))");
    }
    return true;
  } catch (error) {
    console.warn(`mdm integration tests skipped: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    client?.release();
  }
}

const MDM_TABLES = [
  "change_request", "driver_schedule", "customer_version", "item_version",
  "warehouse_version", "address", "driver", "holiday", "item_attachment",
  "item_package", "customer_contact", "vehicle_type", "carrier_qualification",
  "carrier_contract", "carrier_rate", "service_area", "customer", "warehouse",
  "carrier", "item",
];

export async function deleteMdmTenantData(pool: Pool, tenantIds: string[]): Promise<void> {
  for (const table of MDM_TABLES) {
    await pool.query(`delete from mdm.${table} where tenant_id = any($1::uuid[])`, [tenantIds]);
  }
}

export async function insertMdmRow(pool: Pool, table: string, values: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(values);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  await pool.query(`insert into mdm.${table} (${columns.join(", ")}) values (${placeholders.join(", ")})`, Object.values(values));
}

export interface MdmTestApp {
  app: FastifyInstance;
  auditRecords: AuditRecord[];
  files: Map<string, string>;
}

export type MdmTestPortOverrides = {
  [K in keyof Ports]?: Partial<Ports[K]> | undefined;
};

export async function createMdmTestApp(
  pool: Pool,
  options: {
    tenantId: string;
    actorId?: string;
    clockNow?: () => Date;
    ports?: MdmTestPortOverrides;
  },
): Promise<MdmTestApp> {
  const auditRecords: AuditRecord[] = [];
  const files = new Map<string, string>();
  const principal: Principal = {
    userId: options.actorId ?? randomUUID(),
    tenantId: options.tenantId,
    username: "mdm-test",
    roles: ["admin"],
    permissions: ["mdm:read", "mdm:write"],
  };
  const app = Fastify();
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    if (request.headers["x-test-anonymous"] === "true") {
      request.principal = null;
      return;
    }
    const customer = request.headers["x-test-customer-id"];
    const roles = request.headers["x-test-roles"];
    const permissions = request.headers["x-test-permissions"];
    const userId = request.headers["x-test-user-id"];
    request.principal = {
      ...principal,
      ...(typeof customer === "string" ? { customerId: customer } : {}),
      ...(typeof roles === "string" ? { roles: roles.split(",") as Principal["roles"] } : {}),
      ...(typeof permissions === "string"
        ? { permissions: permissions.split(",") as Principal["permissions"] }
        : {}),
      ...(typeof userId === "string" ? { userId } : {}),
    };
  });
  app.setErrorHandler((rawError, _request, reply) => {
    const error = rawError as Error & { statusCode?: number };
    if (error instanceof AppError) {
      reply.status(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
      return;
    }
    const status = error.statusCode ?? 500;
    reply.status(status).send({ error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message: error.message } });
  });
  const ctx = {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: options.clockNow ?? (() => new Date()) },
    config: {
      nodeEnv: "test", apiPort: 0, databaseUrl, jwtSecret: "test",
      defaultTenantId: options.tenantId, defaultTenantSlug: "test",
      corsOrigins: [], publicTrackingEnabled: false,
    },
    ports: {
      audit: { record: async (input: AuditRecord) => { auditRecords.push(input); } },
      files: {
        get: async (tenantId: string, fileId: string) => {
          if (files.get(fileId) !== tenantId) return null;
          return {
            meta: { id: fileId, filename: "test.png", contentType: "image/png", sizeBytes: 1, createdAt: new Date().toISOString() },
            data: new Uint8Array([1]),
          };
        },
        save: async () => { throw new Error("not used in mdm tests"); },
      },
      orders: { hasCustomerReferences: async () => false },
      billing: { hasCustomerReferences: async () => false },
      stock: { hasCustomerReferences: async () => false },
      transport: { hasCustomerReferences: async () => false },
      tracking: { hasCustomerReferences: async () => false },
      platform: { hasCustomerReferences: async () => false },
      ...options.ports,
    },
  } as unknown as ModuleContext;
  registerMdmRoutes(app, ctx);
  await app.ready();
  return { app, auditRecords, files };
}

export async function createMdmTestEnv() {
  const pool = createTestPool();
  const databaseReady = await prepareMdmDatabase(pool);
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const actorId = randomUUID();
  let currentApp: FastifyInstance | undefined;
  let now: () => Date = () => new Date();

  const seedCustomer = async (o: {
    tenant?: string; code?: string; name?: string; email?: string | null;
    contactName?: string | null; contactPhone?: string | null;
  } = {}) => {
    const id = randomUUID();
    await insertMdmRow(pool, "customer", {
      id, tenant_id: o.tenant ?? tenantId, code: o.code ?? `CUS-${id.slice(0, 8)}`,
      name: o.name ?? "Customer", email: o.email ?? null, contact_name: o.contactName ?? null,
      contact_phone: o.contactPhone ?? null, city: "Shanghai",
    });
    return id;
  };
  const seedWarehouse = async (forTenant = tenantId) => {
    const id = randomUUID();
    await insertMdmRow(pool, "warehouse", {
      id, tenant_id: forTenant, code: `WH-${id.slice(0, 8)}`, name: "Main", city: "Shanghai", address: "1 Road",
    });
    return id;
  };
  const seedCarrier = async (forTenant = tenantId) => {
    const id = randomUUID();
    await insertMdmRow(pool, "carrier", {
      id, tenant_id: forTenant, code: `CAR-${id.slice(0, 8)}`, name: "Fast", service_level: "STANDARD",
    });
    return id;
  };
  const seedItem = async (forTenant = tenantId) => {
    const id = randomUUID();
    await insertMdmRow(pool, "item", {
      id, tenant_id: forTenant, sku: `SKU-${id.slice(0, 8)}`, name: "Box", unit: "PCS", weight_kg: 1, volume_m3: 0.1,
    });
    return id;
  };
  const seedAddress = async (
    ownerType: "customer" | "warehouse",
    ownerId: string,
    o: {
      tenant?: string; label?: string; line1?: string; line2?: string | null; city?: string;
      postalCode?: string | null; country?: string; latitude?: number | null; longitude?: number | null;
    } = {},
  ) => {
    const id = randomUUID();
    await insertMdmRow(pool, "address", {
      id, tenant_id: o.tenant ?? tenantId, owner_type: ownerType, owner_id: ownerId,
      label: o.label ?? "HQ", line1: o.line1 ?? "1 Road", line2: o.line2 ?? null,
      city: o.city ?? "Shanghai", postal_code: o.postalCode ?? null, country: o.country ?? "CN",
      latitude: o.latitude ?? null, longitude: o.longitude ?? null,
    });
    return id;
  };

  return {
    pool, databaseReady, tenantId, otherTenantId, actorId,
    async start(options: { ports?: MdmTestPortOverrides } = {}) {
      const result = await createMdmTestApp(pool, {
        tenantId,
        actorId,
        clockNow: () => now(),
        ports: options.ports,
      });
      currentApp = result.app;
      return result;
    },
    async cleanup() {
      if (currentApp) { await currentApp.close(); currentApp = undefined; }
      await deleteMdmTenantData(pool, [tenantId, otherTenantId]);
      now = () => new Date();
    },
    async dispose() {
      if (currentApp) { await currentApp.close(); currentApp = undefined; }
      await pool.end();
    },
    setNow(value: string | Date) {
      const date = typeof value === "string" ? new Date(value) : value;
      now = () => date;
    },
    seedCustomer, seedWarehouse, seedCarrier, seedItem, seedAddress,
  };
}
