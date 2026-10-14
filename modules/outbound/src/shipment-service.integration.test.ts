import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@logistics/contracts";
import { ShipmentService } from "./shipment-service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("shipment lines", () => {
  const tenantId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  let pool: Pool;
  let service: ShipmentService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    service = new ShipmentService(pool);
  });

  afterAll(async () => {
    await pool.query(`delete from outbound.shipment where tenant_id = $1`, [tenantId]);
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
