import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { billingModule } from "@logistics/module-billing";
import { ordersModule } from "@logistics/module-orders";
import { trackingModule } from "@logistics/module-tracking";
import { AuditService } from "./ports.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("partner API key tracking access", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const waybillNo = "WB-PARTNER-1";
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "partner-key-secret-0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "partner-key",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let adminAToken: string;
  let waybill: Waybill;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const platformMigrations = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const directory of [platformMigrations, trackingModule.migrationsDir]) {
      for (const file of readdirSync(directory).sort()) {
        await pool.query(readFileSync(join(directory, file), "utf8"));
      }
    }
    for (const [tenantId, slug] of [
      [tenantA, "partner-a"],
      [tenantB, "partner-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Partner ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await service.createUser({
      tenantId: tenantA,
      username: `admin-${randomUUID().slice(0, 8)}`,
      email: `admin-${randomUUID().slice(0, 8)}@example.test`,
      password: PASSWORD,
      roles: ["admin"],
    });
    adminAToken = (
      await service.issueSession({
        id: adminA.id,
        tenantId: adminA.tenant_id,
        roles: adminA.roles,
      })
    ).token;

    waybill = {
      id: randomUUID(),
      tenantId: tenantA,
      waybillNo,
      orderId: randomUUID(),
      customerId: randomUUID(),
      carrierId: randomUUID(),
      carrierName: "Partner Carrier",
      status: "IN_TRANSIT",
      originCity: "Shanghai",
      destinationCity: "Osaka",
      estimatedDelivery: null,
      createdAt: new Date().toISOString(),
    };
    const transport = {
      getByWaybillNo: async (tenantId: string, requested: string) =>
        tenantId === tenantA && requested === waybillNo ? waybill : null,
      updateStatus: async () => undefined,
    };
    const base = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
    };
    const trackingPorts = trackingModule.createPorts!(base, {
      transport: transport as never,
    } as Partial<Ports>);

    app = Fastify({ logger: false });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      request.principal = await service.authenticate(header.slice("Bearer ".length));
    });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        reply.code(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
    });
    const ctx = {
      ...base,
      ports: {
        ...trackingPorts,
        transport,
        mdm: {
          getCustomer: async () => null,
          customerNames: async () => new Map<string, string>(),
          warehouseNames: async () => new Map<string, string>(),
          getWarehouse: async () => null,
          getItem: async () => null,
          getDefaultCarrier: async () => null,
        },
        reference: { next: async () => 1 },
        orders: {
          getOrderCustomer: async () => null,
          getShipmentMetrics: async () => null,
        },
        outbound: {},
        billing: {},
        audit: new AuditService(pool),
      },
    } as unknown as ModuleContext;
    registerPlatformRoutes(app, ctx);
    trackingModule.registerRoutes(app, ctx);
    ordersModule.registerRoutes(app, ctx);
    billingModule.registerRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
      await pool?.query(`delete from tracking.event where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.api_key where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    }
    await pool?.end();
  });

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  async function createKey(roles: Array<"partner" | "customer">): Promise<{
    id: string;
    token: string;
  }> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminAToken),
      payload: { name: `Key ${roles.join("-")}`, roles },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; token: string };
  }

  it("creates a partner key with tracking permissions only", async () => {
    const key = await createKey(["partner"]);
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(key.token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      principal: {
        tenantId: tenantA,
        roles: ["partner"],
        permissions: ["tracking:read", "tracking:write"],
      },
    });
    expect((me.json() as { principal: { customerId?: string } }).principal.customerId).toBeUndefined();
  });

  it("lets a partner key write and read tracking events", async () => {
    const key = await createKey(["partner"]);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      headers: auth(key.token),
      payload: {
        waybillNo,
        status: "IN_TRANSIT",
        location: "Osaka",
        note: "Partner checkpoint",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      waybillNo,
      status: "IN_TRANSIT",
      location: "Osaka",
      note: "Partner checkpoint",
    });

    const read = await app.inject({
      method: "GET",
      url: `/api/v1/tracking/${waybillNo}`,
      headers: auth(key.token),
    });
    expect(read.statusCode).toBe(200);
    const body = read.json() as { waybill: { waybillNo: string }; events: Array<{ note: string }> };
    expect(body.waybill.waybillNo).toBe(waybillNo);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({ note: "Partner checkpoint" });

    const otherTenant = await app.inject({
      method: "GET",
      url: "/api/v1/tracking/WB-OTHER-TENANT",
      headers: auth(key.token),
    });
    expect(otherTenant.statusCode).toBe(404);
  });

  it("denies orders and billing to a partner key", async () => {
    const key = await createKey(["partner"]);
    for (const url of ["/api/v1/orders", "/api/v1/statements", "/api/v1/platform/users"]) {
      const response = await app.inject({ method: "GET", url, headers: auth(key.token) });
      expect(response.statusCode, url).toBe(403);
    }
  });

  it("denies tracking access to a customer key", async () => {
    const key = await createKey(["customer"]);
    const write = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      headers: auth(key.token),
      payload: { waybillNo, status: "IN_TRANSIT" },
    });
    expect(write.statusCode).toBe(403);

    const read = await app.inject({
      method: "GET",
      url: `/api/v1/tracking/${waybillNo}`,
      headers: auth(key.token),
    });
    expect(read.statusCode).toBe(403);
  });

  it("rejects a revoked partner key", async () => {
    const key = await createKey(["partner"]);
    const revoke = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/api-keys/${key.id}`,
      headers: auth(adminAToken),
    });
    expect(revoke.statusCode).toBe(200);

    const read = await app.inject({
      method: "GET",
      url: `/api/v1/tracking/${waybillNo}`,
      headers: auth(key.token),
    });
    expect(read.statusCode).toBe(401);
  });
});
