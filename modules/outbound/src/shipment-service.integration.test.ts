import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AppError } from "@logistics/contracts";
import { ShipmentService } from "./shipment-service.ts";
import { createTestPool, deleteTenantData, prepareOutboundDatabase } from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOutboundDatabase(pool);
const tenantId = randomUUID();
const service = new ShipmentService(pool);

describe.skipIf(!databaseReady)("shipment lines", () => {
  afterAll(async () => {
    await deleteTenantData(pool, [tenantId]);
    await pool.end();
  });

  it("picks, packs and dispatches a shipment with lines", async () => {
    const shipment = await service.createShipment({
      tenantId,
      orderId: randomUUID(),
      warehouseId: randomUUID(),
      lines: [
        { itemId: randomUUID(), itemName: "Widget", quantity: 5 },
        { itemId: randomUUID(), itemName: "Gadget", quantity: 2 },
      ],
    });

    let detail = await service.getShipment(tenantId, shipment.id);
    expect(detail?.lines).toHaveLength(2);
    expect(detail?.status).toBe("CREATED");

    const big = detail!.lines.find((line) => line.quantity === 5)!;
    const small = detail!.lines.find((line) => line.quantity === 2)!;
    await expect(
      service.confirmPick(tenantId, shipment.id, [{ lineId: big.id, quantity: 3 }]),
    ).resolves.toMatchObject({ status: "CREATED" });

    detail = await service.confirmPick(tenantId, shipment.id, [
      { lineId: big.id, quantity: 5 },
      { lineId: small.id, quantity: 2 },
    ]);
    expect(detail.status).toBe("PICKED");

    await expect(
      service.confirmPack(tenantId, shipment.id, [{ lineId: big.id, quantity: 4 }]),
    ).resolves.toMatchObject({ status: "PICKED" });

    await expect(service.markDispatched(tenantId, shipment.id)).rejects.toBeInstanceOf(AppError);

    await service.confirmPack(tenantId, shipment.id, [
      { lineId: big.id, quantity: 5 },
      { lineId: small.id, quantity: 2 },
    ]);
    await service.markDispatched(tenantId, shipment.id);
    expect((await service.getShipment(tenantId, shipment.id))?.status).toBe("DISPATCHED");
  });

  it("rejects picking more than ordered", async () => {
    const shipment = await service.createShipment({
      tenantId,
      orderId: randomUUID(),
      warehouseId: randomUUID(),
      lines: [{ itemId: randomUUID(), itemName: "Widget", quantity: 1 }],
    });
    const line = (await service.getShipment(tenantId, shipment.id))!.lines[0]!;
    await expect(
      service.confirmPick(tenantId, shipment.id, [{ lineId: line.id, quantity: 2 }]),
    ).rejects.toBeInstanceOf(AppError);
  });
});
