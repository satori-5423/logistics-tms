import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  Customer,
  ModuleContext,
  Permission,
  Ports,
  Principal,
  ShipmentDetail,
  Warehouse,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOutboundRoutes } from "./routes.ts";
import { ShipmentService } from "./shipment-service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const tenantId = randomUUID();
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const now = "2026-12-09T00:00:00.000Z";
const permissions: Permission[] = ["warehouse:read", "warehouse:write"];
const customerId = "33333333-3333-4333-8333-333333333333";
const warehouseId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const customer: Customer = {
  id: customerId,
  code: "CUS-1",
  name: 'ACME, "North" Ltd',
  contactName: "Li, Wei",
  contactPhone: "+86 138",
  email: null,
  city: "Shanghai",
  createdAt: now,
};

const warehouse: Warehouse = {
  id: warehouseId,
  code: "WH-1",
  name: "Shanghai DC",
  city: "Shanghai",
  address: "123 Dock Road",
  active: true,
  createdAt: now,
};

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl,
  jwtSecret: "test-secret",
  defaultTenantId: tenantId,
  defaultTenantSlug: "demo",
  corsOrigins: [],
  publicTrackingEnabled: false,
};

describeWithDb("outbound HTTP integration", () => {
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  let pool: Pool;
  let service: ShipmentService;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 4 });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    service = new ShipmentService(pool);

    const principal: Principal = { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
    const orders = {
      getOrderCustomer: async () => customerId,
      getShipmentMetrics: async () => null,
    } as unknown as Ports["orders"];
    const mdm = {
      getCustomer: async () => customer,
      getWarehouse: async () => warehouse,
    } as unknown as Ports["mdm"];
    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date(now) },
      config,
      ports: { outbound: service, orders, mdm } as unknown as Ports,
    } satisfies ModuleContext;

    app = Fastify({ logger: false });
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
      reply.status(status).send({
        error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message: error instanceof Error ? error.message : "unknown error" },
      });
    });
    registerOutboundRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await pool.query(`delete from outbound.shipment where tenant_id = $1`, [tenantId]);
    await app.close();
    await pool.end();
  });

  it("moves a shipment through lines, picking, packing and dispatch over HTTP", async () => {
    const shipment = await service.createShipment({
      tenantId,
      orderId: randomUUID(),
      warehouseId: randomUUID(),
    });

    const itemA = randomUUID();
    const itemB = randomUUID();
    const setLines = await app.inject({
      method: "PUT",
      url: `/api/v1/shipments/${shipment.id}/lines`,
      payload: {
        lines: [
          { itemId: itemA, itemName: "Widget", quantity: 5 },
          { itemId: itemB, itemName: "Gadget", quantity: 2 },
        ],
      },
    });
    expect(setLines.statusCode).toBe(200);
    const detail = setLines.json<ShipmentDetail>();
    expect(detail).toMatchObject({ id: shipment.id, status: "CREATED" });
    expect(detail.lines).toHaveLength(2);

    const widget = detail.lines.find((line) => line.itemId === itemA)!;
    const gadget = detail.lines.find((line) => line.itemId === itemB)!;

    const read = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipment.id}/lines` });
    expect(read.statusCode).toBe(200);
    expect(read.json<{ items: unknown[] }>().items).toHaveLength(2);

    const partialPick = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/pick`,
      payload: { lines: [{ lineId: widget.id, quantity: 3 }] },
    });
    expect(partialPick.statusCode).toBe(200);
    expect(partialPick.json<ShipmentDetail>().status).toBe("CREATED");

    const fullPick = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/pick`,
      payload: {
        lines: [
          { lineId: widget.id, quantity: 5 },
          { lineId: gadget.id, quantity: 2 },
        ],
      },
    });
    expect(fullPick.statusCode).toBe(200);
    expect(fullPick.json<ShipmentDetail>().status).toBe("PICKED");

    const earlyDispatch = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/dispatch`,
    });
    expect(earlyDispatch.statusCode).toBe(409);
    expect(earlyDispatch.json().error).toMatchObject({ code: "CONFLICT", message: "shipment has unpacked lines" });

    const partialPack = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/pack`,
      payload: { lines: [{ lineId: widget.id, quantity: 4 }] },
    });
    expect(partialPack.statusCode).toBe(200);
    expect(partialPack.json<ShipmentDetail>().status).toBe("PICKED");

    const fullPack = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/pack`,
      payload: {
        lines: [
          { lineId: widget.id, quantity: 5 },
          { lineId: gadget.id, quantity: 2 },
        ],
      },
    });
    expect(fullPack.statusCode).toBe(200);

    const dispatch = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/dispatch`,
    });
    expect(dispatch.statusCode).toBe(200);
    expect(dispatch.json()).toEqual({ ok: true });

    const final = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipment.id}` });
    expect(final.statusCode).toBe(200);
    expect(final.json<ShipmentDetail>()).toMatchObject({ id: shipment.id, status: "DISPATCHED" });
  });

  it("returns a handover manifest and an escaped CSV", async () => {
    const shipment = await service.createShipment({
      tenantId,
      orderId: randomUUID(),
      warehouseId,
      lines: [{ itemId: randomUUID(), itemName: "Bolt, 10mm", quantity: 3 }],
    });

    const json = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipment.id}/handover` });
    expect(json.statusCode).toBe(200);
    expect(json.json()).toMatchObject({
      shipmentId: shipment.id,
      orderId: shipment.orderId,
      status: "CREATED",
      recipient: { id: customerId, name: 'ACME, "North" Ltd', contactName: "Li, Wei", city: "Shanghai" },
      warehouse: { id: warehouseId, name: "Shanghai DC", address: "123 Dock Road" },
      lines: [{ itemName: "Bolt, 10mm", quantity: 3, pickedQuantity: 0, packedQuantity: 0 }],
      totals: { lineCount: 1, quantity: 3, pickedQuantity: 0, packedQuantity: 0 },
    });

    const csv = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipment.id}/handover.csv` });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toBe(`attachment; filename="handover-${shipment.id}.csv"`);
    expect(csv.body.startsWith("\uFEFF")).toBe(true);
    expect(csv.body).toContain('"ACME, ""North"" Ltd"');
    expect(csv.body).toContain('"Bolt, 10mm"');
  });

  it("rejects unknown shipments and unknown lines", async () => {
    const missingId = randomUUID();
    const missing = await app.inject({ method: "GET", url: `/api/v1/shipments/${missingId}` });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toMatchObject({ code: "NOT_FOUND", message: "shipment not found" });

    const missingHandover = await app.inject({ method: "GET", url: `/api/v1/shipments/${missingId}/handover` });
    expect(missingHandover.statusCode).toBe(404);

    const missingCsv = await app.inject({ method: "GET", url: `/api/v1/shipments/${missingId}/handover.csv` });
    expect(missingCsv.statusCode).toBe(404);

    const shipment = await service.createShipment({ tenantId, orderId: randomUUID(), warehouseId: randomUUID() });
    await app.inject({
      method: "PUT",
      url: `/api/v1/shipments/${shipment.id}/lines`,
      payload: { lines: [{ itemId: randomUUID(), itemName: "Widget", quantity: 1 }] },
    });

    const unknownLine = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${shipment.id}/pick`,
      payload: { lines: [{ lineId: randomUUID(), quantity: 1 }] },
    });
    expect(unknownLine.statusCode).toBe(404);
    expect(unknownLine.json().error.code).toBe("NOT_FOUND");
  });

  it("locks lines once the shipment is dispatched", async () => {
    // A shipment without lines follows the legacy CREATED -> DISPATCHED path.
    const shipment = await service.createShipment({ tenantId, orderId: randomUUID(), warehouseId: randomUUID() });
    await service.markDispatched(tenantId, shipment.id);

    const response = await app.inject({
      method: "PUT",
      url: `/api/v1/shipments/${shipment.id}/lines`,
      payload: { lines: [{ itemId: randomUUID(), itemName: "Widget", quantity: 1 }] },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("CONFLICT");
  });
});
