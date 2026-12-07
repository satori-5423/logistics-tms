import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  ModuleContext,
  Permission,
  Ports,
  Principal,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerInboundRoutes } from "./routes.ts";
import { createTestPool, deleteTenantData, prepareInboundDatabase } from "./test-database.ts";

const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const pool = createTestPool();
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

const databaseReady = await prepareInboundDatabase(pool);

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  defaultTenantId: "00000000-0000-0000-0000-000000000001",
  defaultTenantSlug: "demo",
  corsOrigins: [],
  publicTrackingEnabled: false,
};

interface ItemFixture {
  id: string;
  sku: string;
  name: string;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
  items: ItemFixture[];
}

function newFixture(items: Array<{ sku: string; name: string }>): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    items: items.map((item) => ({ id: randomUUID(), ...item })),
  };
}

function createContext(fixtures: Fixture[]): ModuleContext {
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.find(
        (entry) =>
          entry.tenantId === tenantId &&
          (entry.warehouseId === warehouseId || entry.otherWarehouseId === warehouseId),
      )
        ? {
            id: warehouseId,
            code: "WH-TEST",
            name: "Test warehouse",
            city: null,
            address: null,
            active: true,
            createdAt: "2026-12-09T00:00:00.000Z",
          }
        : null,
    getItemBySku: async (tenantId: string, sku: string) => {
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
      const item = fixture?.items.find((entry) => entry.sku === sku);
      return item
        ? {
            id: item.id,
            sku: item.sku,
            name: item.name,
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: true,
            expiryTracked: false,
          }
        : null;
    },
    itemNames: async () => new Map(),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: { mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  options: { permissions?: Permission[]; authenticated?: boolean } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const authenticated = options.authenticated ?? true;
  const caller = principal(tenantId, options.permissions ?? ["warehouse:read"]);
  app.addHook("onRequest", async (request) => {
    request.principal = authenticated ? caller : null;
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
  registerInboundRoutes(app, createContext(fixtures));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertLocation(input: {
  tenantId: string;
  warehouseId: string;
  code: string;
  name: string;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.location (id, tenant_id, warehouse_id, code, name)
     values ($1, $2, $3, $4, $5)`,
    [id, input.tenantId, input.warehouseId, input.code, input.name],
  );
  return id;
}

async function insertAsn(input: {
  tenantId: string;
  warehouseId: string;
  asnNo: string;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.asn (id, tenant_id, asn_no, warehouse_id, supplier_name, expected_at)
     values ($1, $2, $3, $4, 'Supplier', now())`,
    [id, input.tenantId, input.asnNo, input.warehouseId],
  );
  return id;
}

function scan(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/scan${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("scan resolution", () => {
  it("returns item, location and ASN matches in fixed order", async () => {
    const fixture = newFixture([{ sku: "MIX", name: "Mixed item" }]);
    await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "MIX",
      name: "Aisle one",
    });
    await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      code: "MIX",
      name: "Aisle two",
    });
    const asnId = await insertAsn({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      asnNo: "MIX",
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const response = await scan(app, "?code=MIX");
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.query).toBe("MIX");
      expect(body.matches.map((match: { kind: string }) => match.kind)).toEqual([
        "item",
        "location",
        "location",
        "asn",
      ]);
      expect(body.matches[0]).toMatchObject({
        kind: "item",
        id: fixture.items[0]!.id,
        code: "MIX",
        label: "Mixed item",
      });
      const locations = body.matches.filter(
        (match: { kind: string }) => match.kind === "location",
      );
      expect(locations).toHaveLength(2);
      expect(
        locations.find(
          (match: { warehouseId: string }) => match.warehouseId === fixture.warehouseId,
        ),
      ).toMatchObject({ kind: "location", warehouseId: fixture.warehouseId });
      expect(
        locations.find(
          (match: { warehouseId: string }) => match.warehouseId === fixture.otherWarehouseId,
        ),
      ).toMatchObject({ kind: "location", warehouseId: fixture.otherWarehouseId });
      expect(body.matches[3]).toMatchObject({ kind: "asn", id: asnId, warehouseId: fixture.warehouseId });

      const firstWarehouse = await scan(app, `?code=MIX&warehouseId=${fixture.warehouseId}`);
      expect(firstWarehouse.json().matches.map((match: { kind: string }) => match.kind)).toEqual([
        "item",
        "location",
        "asn",
      ]);
      const secondWarehouse = await scan(app, `?code=MIX&warehouseId=${fixture.otherWarehouseId}`);
      expect(secondWarehouse.json().matches.map((match: { kind: string }) => match.kind)).toEqual([
        "item",
        "location",
      ]);
    } finally {
      await app.close();
    }
  });

  it("matches case-insensitively and trims whitespace", async () => {
    const fixture = newFixture([
      { sku: "MIX", name: "Mixed item" },
      { sku: "lower-sku", name: "Lower SKU" },
    ]);
    await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "A-01",
      name: "Aisle",
    });
    await insertAsn({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      asnNo: "ASN-001",
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const item = await scan(app, "?code=%20LOWER-SKU%20");
      expect(item.json().matches).toEqual([
        expect.objectContaining({ kind: "item", code: "lower-sku", label: "Lower SKU" }),
      ]);

      const location = await scan(app, "?code=%20a-01%20");
      expect(location.json().matches).toEqual([
        expect.objectContaining({ kind: "location", code: "A-01", label: "Aisle" }),
      ]);

      const asn = await scan(app, "?code=%20asn-001%20");
      expect(asn.json().matches).toEqual([
        expect.objectContaining({ kind: "asn", code: "ASN-001" }),
      ]);
    } finally {
      await app.close();
    }
  });

  it("isolates tenants", async () => {
    const fixtureA = newFixture([{ sku: "MIX", name: "A item" }]);
    const fixtureB = newFixture([{ sku: "MIX", name: "B item" }]);
    const fixtures = [fixtureA, fixtureB];
    const locationA = await insertLocation({
      tenantId: fixtureA.tenantId,
      warehouseId: fixtureA.warehouseId,
      code: "MIX",
      name: "A aisle",
    });
    const asnA = await insertAsn({
      tenantId: fixtureA.tenantId,
      warehouseId: fixtureA.warehouseId,
      asnNo: "MIX",
    });
    const locationB = await insertLocation({
      tenantId: fixtureB.tenantId,
      warehouseId: fixtureB.warehouseId,
      code: "MIX",
      name: "B aisle",
    });
    const asnB = await insertAsn({
      tenantId: fixtureB.tenantId,
      warehouseId: fixtureB.warehouseId,
      asnNo: "MIX",
    });
    const appA = await buildApp(fixtures, fixtureA.tenantId);
    const appB = await buildApp(fixtures, fixtureB.tenantId);
    try {
      const bodyA = (await scan(appA, "?code=MIX")).json();
      expect(bodyA.matches.map((match: { id: string }) => match.id)).toEqual([
        fixtureA.items[0]!.id,
        locationA,
        asnA,
      ]);

      const bodyB = (await scan(appB, "?code=MIX")).json();
      expect(bodyB.matches.map((match: { id: string }) => match.id)).toEqual([
        fixtureB.items[0]!.id,
        locationB,
        asnB,
      ]);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("returns empty matches and validates code, warehouse and permissions", async () => {
    const fixture = newFixture([{ sku: "MIX", name: "Mixed item" }]);
    const app = await buildApp([fixture], fixture.tenantId);
    const unauthenticated = await buildApp([fixture], fixture.tenantId, { authenticated: false });
    const readOnly = await buildApp([fixture], fixture.tenantId, { permissions: [] });
    try {
      const none = await scan(app, "?code=NOPE");
      expect(none.statusCode).toBe(200);
      expect(none.json()).toEqual({ query: "NOPE", matches: [] });

      expect((await scan(app)).statusCode).toBe(400);
      expect((await scan(app, "?code=%20%20")).statusCode).toBe(400);
      expect((await scan(app, `?code=${"C".repeat(121)}`)).statusCode).toBe(400);
      expect((await scan(app, "?code=MIX&warehouseId=nope")).statusCode).toBe(400);
      expect((await scan(app, `?code=MIX&warehouseId=${randomUUID()}`)).statusCode).toBe(404);
      expect((await scan(unauthenticated, "?code=MIX")).statusCode).toBe(401);
      expect((await scan(readOnly, "?code=MIX")).statusCode).toBe(403);
    } finally {
      await app.close();
      await unauthenticated.close();
      await readOnly.close();
    }
  });
});
