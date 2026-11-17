import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  ModuleContext,
  Permission,
  OutboundPort,
  Ports,
  Principal,
  TrackingPort,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerInboundRoutes } from "./routes.ts";
import { StockService } from "./stock-service.ts";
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
  name: string;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  secondWarehouseId: string;
  raw: ItemFixture;
  kit: ItemFixture;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    secondWarehouseId: randomUUID(),
    raw: { id: randomUUID(), name: "Raw material" },
    kit: { id: randomUUID(), name: "Finished kit" },
  };
}

function itemNames(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  if (!fixture) return names;
  if (wanted.has(fixture.raw.id)) names.set(fixture.raw.id, fixture.raw.name);
  if (wanted.has(fixture.kit.id)) names.set(fixture.kit.id, fixture.kit.name);
  return names;
}

function createContext(
  fixtures: Fixture[],
  overrides: { outbound?: OutboundPort; tracking?: TrackingPort } = {},
): ModuleContext {
  const stock = new StockService(pool, async (tenantId, ids) => itemNames(fixtures, tenantId, ids));
  const outbound = overrides.outbound ?? ({ list: async () => [] } as unknown as OutboundPort);
  const tracking =
    overrides.tracking ?? ({ listEvents: async () => [] } as unknown as TrackingPort);
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.some(
        (entry) =>
          entry.tenantId === tenantId &&
          (entry.warehouseId === warehouseId || entry.secondWarehouseId === warehouseId),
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
    getItem: async (tenantId: string, itemId: string) => {
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
      if (!fixture) return null;
      const item = itemId === fixture.raw.id ? fixture.raw : itemId === fixture.kit.id ? fixture.kit : null;
      return item
        ? {
            id: item.id,
            sku: item.name,
            name: item.name,
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: true,
            expiryTracked: false,
          }
        : null;
    },
    itemNames: async (tenantId: string, ids: string[]) => itemNames(fixtures, tenantId, ids),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-12T04:00:00.000Z") },
    config,
    ports: { stock, mdm, audit, outbound, tracking } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  permissions: Permission[] = ["warehouse:read", "warehouse:write"],
  overrides: { outbound?: OutboundPort; tracking?: TrackingPort } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const caller = principal(tenantId, permissions);
  app.addHook("onRequest", async (request) => {
    request.principal = caller;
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
  registerInboundRoutes(app, createContext(fixtures, overrides));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

function trace(app: App, batch: string) {
  return app.inject({ method: "GET", url: `/api/v1/inbound/traceability/${encodeURIComponent(batch)}` });
}

async function stockId(tenantId: string, warehouseId: string, itemId: string, batch: string) {
  const { rows } = await pool.query<{ id: string }>(
    `select id from inbound.stock
      where tenant_id = $1 and warehouse_id = $2 and item_id = $3 and batch = $4`,
    [tenantId, warehouseId, itemId, batch],
  );
  return rows[0]?.id;
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("batch traceability", () => {
  it("returns stock rows and batch movements from receiving, ASN, adjustment, return and kits", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    const stock = new StockService(pool, async (tenantId, ids) => itemNames([fixture], tenantId, ids));
    try {
      // Generic receiving in two warehouses.
      expect(
        (await app.inject({
          method: "POST",
          url: "/api/v1/stock/receive",
          payload: { warehouseId: fixture.warehouseId, itemId: fixture.raw.id, quantity: 10, batch: "RAW-1" },
        })).statusCode,
      ).toBe(201);
      expect(
        (await app.inject({
          method: "POST",
          url: "/api/v1/stock/receive",
          payload: {
            warehouseId: fixture.secondWarehouseId,
            itemId: fixture.raw.id,
            quantity: 4,
            batch: "RAW-1",
          },
        })).statusCode,
      ).toBe(201);

      // ASN receipt.
      const asn = await app.inject({
        method: "POST",
        url: "/api/v1/inbound/asns",
        payload: {
          asnNo: "ASN-TRACE",
          warehouseId: fixture.warehouseId,
          supplierName: "Supplier",
          expectedAt: "2026-12-12T04:00:00.000Z",
          lines: [{ itemId: fixture.raw.id, quantity: 3, batch: "RAW-1" }],
        },
      });
      expect(asn.statusCode).toBe(201);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/asns/${asn.json().id}/receive`,
          payload: { lines: [{ lineId: asn.json().lines[0].id, quantity: 3 }] },
        })).statusCode,
      ).toBe(200);

      // Adjustment.
      const rawStockId = await stockId(fixture.tenantId, fixture.warehouseId, fixture.raw.id, "RAW-1");
      expect(rawStockId).toBeTruthy();
      const adjustment = await app.inject({
        method: "POST",
        url: "/api/v1/inbound/stock-adjustments",
        payload: { stockId: rawStockId, delta: 5, reason: "count" },
      });
      expect(adjustment.statusCode).toBe(201);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/stock-adjustments/${adjustment.json().id}/approve`,
        })).statusCode,
      ).toBe(200);

      // Return GOOD restock.
      const returned = await app.inject({
        method: "POST",
        url: "/api/v1/inbound/returns",
        payload: {
          returnNo: "RET-TRACE",
          warehouseId: fixture.warehouseId,
          lines: [{ itemId: fixture.raw.id, quantity: 2, batch: "RAW-1" }],
        },
      });
      expect(returned.statusCode).toBe(201);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/returns/${returned.json().id}/dispose`,
          payload: { lines: [{ lineId: returned.json().lines[0].id, disposition: "GOOD" }] },
        })).statusCode,
      ).toBe(200);

      // Kit assembly consumes RAW-1.
      const kit = await app.inject({
        method: "POST",
        url: "/api/v1/inbound/kits",
        payload: { kitItemId: fixture.kit.id, components: [{ itemId: fixture.raw.id, quantity: 1 }] },
      });
      expect(kit.statusCode).toBe(201);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/kits/${kit.json().id}/assemble`,
          payload: { warehouseId: fixture.warehouseId, quantity: 2 },
        })).statusCode,
      ).toBe(200);

      // Allocate and hold some of the remaining batch to check the stock rows.
      const allocationOrder = randomUUID();
      await stock.allocate(fixture.tenantId, allocationOrder, fixture.warehouseId, [
        { itemId: fixture.raw.id, quantity: 1, batch: "RAW-1" },
      ]);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/stock/${rawStockId}/holds`,
          payload: { quantity: 2, reason: "QA" },
        })).statusCode,
      ).toBe(201);

      await stock.commit(fixture.tenantId, allocationOrder);

      const response = await trace(app, "RAW-1");
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.batch).toBe("RAW-1");
      expect(body.stock).toHaveLength(2);

      const first = body.stock.find(
        (line: { warehouseId: string }) => line.warehouseId === fixture.warehouseId,
      );
      expect(first).toMatchObject({
        itemId: fixture.raw.id,
        itemName: "Raw material",
        warehouseId: fixture.warehouseId,
        batch: "RAW-1",
        qtyOnHand: 17,
        qtyAllocated: 0,
        qtyHeld: 2,
        qtyAvailable: 15,
      });
      expect(
        body.stock.find((line: { warehouseId: string }) => line.warehouseId === fixture.secondWarehouseId),
      ).toMatchObject({ qtyOnHand: 4, qtyAllocated: 0, qtyHeld: 0, qtyAvailable: 4 });

      const movements = body.movements as Array<{
        kind: string;
        quantity: number;
        itemName: string;
        occurredAt: string;
      }>;
      expect(movements.every((movement) => movement.itemName === "Raw material")).toBe(true);
      expect(movements.map((movement) => movement.kind)).toEqual(
        expect.arrayContaining([
          "RECEIVE",
          "ASN_RECEIVE",
          "ADJUSTMENT",
          "RETURN_GOOD",
          "KIT_ASSEMBLE_CONSUME",
          "ALLOCATION_COMMIT",
        ]),
      );
      expect(
        movements
          .filter((movement) => movement.kind === "RECEIVE")
          .map((movement) => movement.quantity)
          .sort((a, b) => a - b),
      ).toEqual([4, 10]);
      expect(movements.find((movement) => movement.kind === "ASN_RECEIVE")?.quantity).toBe(3);
      expect(movements.find((movement) => movement.kind === "ADJUSTMENT")?.quantity).toBe(5);
      expect(movements.find((movement) => movement.kind === "RETURN_GOOD")?.quantity).toBe(2);
      expect(movements.find((movement) => movement.kind === "KIT_ASSEMBLE_CONSUME")?.quantity).toBe(-2);
      const committed = movements.find((movement) => movement.kind === "ALLOCATION_COMMIT");
      expect(committed).toMatchObject({
        quantity: -1,
        referenceType: "order",
        referenceId: allocationOrder,
      });

      const times = movements.map((movement) => Date.parse(movement.occurredAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));
    } finally {
      await app.close();
    }
  });

  it("links allocation commits to shipments and tracking events", async () => {
    const fixture = newFixture();
    const shippedOrder = randomUUID();
    const noWaybillOrder = randomUUID();
    const noShipmentOrder = randomUUID();
    const shippedShipmentId = randomUUID();
    const noWaybillShipmentId = randomUUID();
    const events = [
      {
        id: randomUUID(),
        waybillNo: "WB-1",
        status: "DELIVERED",
        location: "Shanghai",
        note: null,
        occurredAt: "2026-12-12T06:00:00.000Z",
      },
      {
        id: randomUUID(),
        waybillNo: "WB-1",
        status: "PICKED",
        location: "Shanghai",
        note: null,
        occurredAt: "2026-12-12T04:00:00.000Z",
      },
      {
        id: randomUUID(),
        waybillNo: "WB-1",
        status: "IN_TRANSIT",
        location: "Suzhou",
        note: null,
        occurredAt: "2026-12-12T05:00:00.000Z",
      },
    ];
    const outbound = {
      list: async (tenantId: string) =>
        tenantId === fixture.tenantId
          ? [
              {
                id: shippedShipmentId,
                orderId: shippedOrder,
                warehouseId: fixture.warehouseId,
                status: "DISPATCHED",
                waybillNo: "WB-1",
                createdAt: "2026-12-12T04:00:00.000Z",
              },
              {
                id: noWaybillShipmentId,
                orderId: noWaybillOrder,
                warehouseId: fixture.warehouseId,
                status: "CREATED",
                waybillNo: null,
                createdAt: "2026-12-12T04:00:00.000Z",
              },
            ]
          : [],
    } as unknown as OutboundPort;
    const tracking = {
      listEvents: async (tenantId: string, waybillNo: string) =>
        tenantId === fixture.tenantId && waybillNo === "WB-1" ? events : [],
    } as unknown as TrackingPort;

    const app = await buildApp([fixture], fixture.tenantId, undefined, { outbound, tracking });
    const stock = new StockService(pool, async () => new Map());
    try {
      expect(
        (await app.inject({
          method: "POST",
          url: "/api/v1/stock/receive",
          payload: { warehouseId: fixture.warehouseId, itemId: fixture.raw.id, quantity: 10, batch: "SHIP-1" },
        })).statusCode,
      ).toBe(201);
      for (const orderId of [shippedOrder, noWaybillOrder, noShipmentOrder]) {
        await stock.allocate(fixture.tenantId, orderId, fixture.warehouseId, [
          { itemId: fixture.raw.id, quantity: 1, batch: "SHIP-1" },
        ]);
        await stock.commit(fixture.tenantId, orderId);
      }

      const response = await trace(app, "SHIP-1");
      expect(response.statusCode).toBe(200);
      const shipments = response.json().shipments as Array<{
        orderId: string;
        shipmentId: string | null;
        waybillNo: string | null;
        status: string | null;
        events: Array<{ status: string; occurredAt: string }>;
        reason: string | null;
      }>;
      expect(shipments).toHaveLength(3);

      const shipped = shipments.find((shipment) => shipment.orderId === shippedOrder);
      expect(shipped).toMatchObject({
        shipmentId: shippedShipmentId,
        waybillNo: "WB-1",
        status: "DISPATCHED",
        reason: null,
      });
      expect(shipped!.events.map((event) => event.status)).toEqual([
        "PICKED",
        "IN_TRANSIT",
        "DELIVERED",
      ]);
      const times = shipped!.events.map((event) => Date.parse(event.occurredAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));

      expect(shipments.find((shipment) => shipment.orderId === noWaybillOrder)).toMatchObject({
        shipmentId: noWaybillShipmentId,
        waybillNo: null,
        status: "CREATED",
        events: [],
        reason: "waybill not assigned",
      });
      expect(shipments.find((shipment) => shipment.orderId === noShipmentOrder)).toMatchObject({
        shipmentId: null,
        waybillNo: null,
        status: null,
        events: [],
        reason: "shipment not found",
      });
    } finally {
      await app.close();
    }
  });

  it("returns 404 for unknown batches, other tenants and unauthorised callers", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const app = await buildApp([fixture, other], fixture.tenantId);
    const otherApp = await buildApp([fixture, other], other.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, []);
    try {
      expect((await trace(app, "MISSING")).statusCode).toBe(404);
      await app.inject({
        method: "POST",
        url: "/api/v1/stock/receive",
        payload: { warehouseId: fixture.warehouseId, itemId: fixture.raw.id, quantity: 1, batch: "RAW-2" },
      });
      expect((await trace(otherApp, "RAW-2")).statusCode).toBe(404);
      expect((await trace(app, "RAW-2")).statusCode).toBe(200);
      const forbidden = await trace(readOnly, "RAW-2");
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
      await otherApp.close();
      await readOnly.close();
    }
  });
});
