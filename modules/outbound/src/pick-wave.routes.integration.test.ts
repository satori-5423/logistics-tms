import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Permission, Ports, Principal, Shipment } from "@logistics/contracts";
import { ShipmentService } from "./shipment-service.ts";
import {
  createOutboundTestApp,
  createTestContext,
  createTestPool,
  deleteTenantData,
  prepareOutboundDatabase,
  type OutboundTestApp,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOutboundDatabase(pool);

const tenantId = randomUUID();
const otherTenantId = randomUUID();
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const warehouseId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const otherWarehouseId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const permissions: Permission[] = ["warehouse:read", "warehouse:write"];

interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string;
}

describe.skipIf(!databaseReady)("pick wave HTTP integration", () => {
  let service: ShipmentService;
  let ctx: ModuleContext;
  let app: OutboundTestApp;
  let audits: AuditEntry[];

  async function seedShipment(
    tenant: string,
    warehouse: string,
    lines: Array<{ itemId?: string; itemName: string; quantity: number }>,
  ): Promise<Shipment> {
    return service.createShipment({
      tenantId: tenant,
      orderId: randomUUID(),
      warehouseId: warehouse,
      lines: lines.map((line) => ({
        itemId: line.itemId ?? randomUUID(),
        itemName: line.itemName,
        quantity: line.quantity,
      })),
    });
  }

  beforeAll(async () => {
    service = new ShipmentService(pool);
    audits = [];
    const audit = {
      record: async (input: { action: string; entity: string; entityId?: string }) => {
        audits.push({ action: input.action, entity: input.entity, entityId: input.entityId });
      },
    } as unknown as Ports["audit"];
    ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantId,
      ports: { outbound: service, audit },
    });
    const principal: Principal = {
      userId,
      tenantId,
      username: "warehouse-user",
      roles: ["warehouse"],
      permissions,
    };
    app = await createOutboundTestApp(ctx, principal);
  });

  afterAll(async () => {
    await deleteTenantData(pool, [tenantId, otherTenantId]);
    await app.close();
    await pool.end();
  });

  it("creates a wave and returns the aggregated pick list", async () => {
    const widget = randomUUID();
    const gadget = randomUUID();
    const first = await seedShipment(tenantId, warehouseId, [
      { itemId: widget, itemName: "Widget", quantity: 2 },
      { itemId: gadget, itemName: "Gadget", quantity: 1 },
    ]);
    const second = await seedShipment(tenantId, warehouseId, [
      { itemId: widget, itemName: "Widget", quantity: 3 },
    ]);

    await pool.query(
      `update outbound.shipment_line
          set picked_quantity = 2, packed_quantity = 1
        where tenant_id = $1 and shipment_id = $2 and item_id = $3`,
      [tenantId, first.id, widget],
    );
    await pool.query(
      `update outbound.shipment_line
          set picked_quantity = 1
        where tenant_id = $1 and shipment_id = $2 and item_id = $3`,
      [tenantId, second.id, widget],
    );

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [first.id, second.id] },
    });
    expect(created.statusCode).toBe(201);
    const wave = created.json();
    expect(wave).toMatchObject({
      warehouseId,
      status: "OPEN",
      shipmentCount: 2,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
    });
    expect(wave.shipments).toHaveLength(2);
    expect(wave.shipments.map((shipment: { id: string }) => shipment.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );

    const items = new Map(
      wave.items.map((item: { itemName: string }) => [item.itemName, item]),
    ) as Map<string, { quantity: number; pickedQuantity: number; packedQuantity: number }>;
    expect(items.get("Widget")).toMatchObject({ quantity: 5, pickedQuantity: 3, packedQuantity: 1 });
    expect(items.get("Gadget")).toMatchObject({ quantity: 1, pickedQuantity: 0, packedQuantity: 0 });

    const detail = await app.inject({ method: "GET", url: `/api/v1/pick-waves/${wave.id}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ id: wave.id, shipmentCount: 2 });
    expect(detail.json().items).toHaveLength(2);

    const list = await app.inject({ method: "GET", url: "/api/v1/pick-waves?status=OPEN" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((row: { id: string }) => row.id)).toContain(wave.id);

    expect(audits.map((entry) => entry.action)).toContain("pick_wave.create");
  });

  it("blocks active occupation and releases the shipment on cancel", async () => {
    const shipment = await seedShipment(tenantId, warehouseId, [
      { itemId: randomUUID(), itemName: "Widget", quantity: 1 },
    ]);

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [shipment.id] },
    });
    expect(first.statusCode).toBe(201);

    const conflict = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [shipment.id] },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error).toMatchObject({ code: "CONFLICT" });
    expect(conflict.json().error.message).toContain(shipment.id);

    const cancelled = await app.inject({
      method: "PATCH",
      url: `/api/v1/pick-waves/${first.json().id}/cancel`,
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: "CANCELLED" });
    expect(cancelled.json().cancelledAt).not.toBeNull();

    const reused = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [shipment.id] },
    });
    expect(reused.statusCode).toBe(201);
  });

  it("validates shipments and rejects invalid waves", async () => {
    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [randomUUID()] },
    });
    expect(missing.statusCode).toBe(404);

    const otherTenantShipment = await seedShipment(otherTenantId, warehouseId, [
      { itemId: randomUUID(), itemName: "Widget", quantity: 1 },
    ]);
    const crossTenant = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [otherTenantShipment.id] },
    });
    expect(crossTenant.statusCode).toBe(404);

    const otherWarehouse = await seedShipment(tenantId, otherWarehouseId, [
      { itemId: randomUUID(), itemName: "Widget", quantity: 1 },
    ]);
    const wrongWarehouse = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [otherWarehouse.id] },
    });
    expect(wrongWarehouse.statusCode).toBe(409);

    const picked = await seedShipment(tenantId, warehouseId, [
      { itemId: randomUUID(), itemName: "Widget", quantity: 1 },
    ]);
    await pool.query(`update outbound.shipment set status = 'PICKED' where tenant_id = $1 and id = $2`, [
      tenantId,
      picked.id,
    ]);
    const notCreated = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [picked.id] },
    });
    expect(notCreated.statusCode).toBe(409);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [picked.id, picked.id] },
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json().error.code).toBe("VALIDATION_FAILED");

    const unknownDetail = await app.inject({
      method: "GET",
      url: `/api/v1/pick-waves/${randomUUID()}`,
    });
    expect(unknownDetail.statusCode).toBe(404);
  });

  it("enforces the wave state machine", async () => {
    const shipment = await seedShipment(tenantId, warehouseId, [
      { itemId: randomUUID(), itemName: "Widget", quantity: 1 },
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [shipment.id] },
    });
    const waveId = created.json().id as string;

    const started = await app.inject({ method: "POST", url: `/api/v1/pick-waves/${waveId}/start` });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toMatchObject({ status: "PICKING" });
    expect(started.json().startedAt).not.toBeNull();

    const startAgain = await app.inject({ method: "POST", url: `/api/v1/pick-waves/${waveId}/start` });
    expect(startAgain.statusCode).toBe(409);

    const completed = await app.inject({ method: "POST", url: `/api/v1/pick-waves/${waveId}/complete` });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({ status: "COMPLETED" });
    expect(completed.json().completedAt).not.toBeNull();

    const completeAgain = await app.inject({
      method: "POST",
      url: `/api/v1/pick-waves/${waveId}/complete`,
    });
    expect(completeAgain.statusCode).toBe(409);

    const cancelCompleted = await app.inject({
      method: "PATCH",
      url: `/api/v1/pick-waves/${waveId}/cancel`,
    });
    expect(cancelCompleted.statusCode).toBe(409);

    // Completed waves no longer occupy the shipment.
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/pick-waves",
      payload: { warehouseId, shipmentIds: [shipment.id] },
    });
    expect(second.statusCode).toBe(201);
    const secondId = second.json().id as string;
    await app.inject({ method: "POST", url: `/api/v1/pick-waves/${secondId}/start` });
    const cancelled = await app.inject({ method: "PATCH", url: `/api/v1/pick-waves/${secondId}/cancel` });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: "CANCELLED" });

    expect(audits.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["pick_wave.start", "pick_wave.complete", "pick_wave.cancel"]),
    );
  });

  it("rejects malformed wave ids with 400", async () => {
    const badId = "not-a-uuid";
    const requests = [
      { method: "GET" as const, url: `/api/v1/pick-waves/${badId}` },
      { method: "POST" as const, url: `/api/v1/pick-waves/${badId}/start` },
      { method: "POST" as const, url: `/api/v1/pick-waves/${badId}/complete` },
      { method: "PATCH" as const, url: `/api/v1/pick-waves/${badId}/cancel` },
    ];

    for (const request of requests) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("requires warehouse:write for wave mutations", async () => {
    const readOnly = await createOutboundTestApp(ctx, {
      userId,
      tenantId,
      username: "warehouse-reader",
      roles: ["warehouse"],
      permissions: ["warehouse:read"],
    });
    try {
      const response = await readOnly.inject({
        method: "POST",
        url: "/api/v1/pick-waves",
        payload: { warehouseId, shipmentIds: [randomUUID()] },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    } finally {
      await readOnly.close();
    }
  });
});
