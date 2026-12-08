import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { StockService } from "./stock-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 8 });
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

/** Apply the module migrations so the test also works before `db:migrate` (CI). */
async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const file of files) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(`inbound integration tests skipped: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const service = new StockService(pool, async (_tenantId, ids) => new Map(ids.map((id) => [id, id])));

interface StockSeed {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch: string;
  quantity: number;
  expiryDate?: string;
  createdAt?: string;
}

async function insertStock(seed: StockSeed): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::timestamptz, now()))`,
    [
      id,
      seed.tenantId,
      seed.warehouseId,
      seed.itemId,
      seed.batch,
      seed.expiryDate ?? null,
      seed.quantity,
      seed.createdAt ?? null,
    ],
  );
  return id;
}

interface LotView {
  id: string;
  batch: string;
  qtyOnHand: number;
  qtyAllocated: number;
  available: number;
}

async function lotsFor(tenantId: string): Promise<LotView[]> {
  const { rows } = await pool.query<{
    id: string;
    batch: string;
    qty_on_hand: number;
    qty_allocated: number;
    available: string;
  }>(
    `select id, batch, qty_on_hand, qty_allocated, (qty_on_hand - qty_allocated)::text as available
       from inbound.stock where tenant_id = $1 order by batch`,
    [tenantId],
  );
  return rows.map((row) => ({
    id: row.id,
    batch: row.batch,
    qtyOnHand: Number(row.qty_on_hand),
    qtyAllocated: Number(row.qty_allocated),
    available: Number(row.available),
  }));
}

async function allocationsFor(tenantId: string, orderId: string): Promise<Array<{ batch: string; quantity: number }>> {
  const { rows } = await pool.query<{ batch: string; quantity: number }>(
    `select s.batch, a.quantity
       from inbound.allocation a
       join inbound.stock s on s.id = a.stock_id
      where a.tenant_id = $1 and a.order_id = $2
      order by s.batch`,
    [tenantId, orderId],
  );
  return rows.map((row) => ({ batch: row.batch, quantity: Number(row.quantity) }));
}

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from inbound.allocation where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from inbound.stock where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("StockService allocation", () => {
  it("consumes the earliest expiry first and lots without expiry last", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "NEVER", quantity: 5 });
    await insertStock({ tenantId, warehouseId, itemId, batch: "LATE", quantity: 10, expiryDate: "2026-06-30" });
    await insertStock({ tenantId, warehouseId, itemId, batch: "EARLY", quantity: 3, expiryDate: "2026-01-31" });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 5 }]);

    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([
      { batch: "EARLY", quantity: 3 },
      { batch: "LATE", quantity: 2 },
    ]);
    const lots = await lotsFor(tenantId);
    expect(lots.find((entry) => entry.batch === "EARLY")?.available).toBe(0);
    expect(lots.find((entry) => entry.batch === "LATE")?.available).toBe(8);
    expect(lots.find((entry) => entry.batch === "NEVER")?.available).toBe(5);
    const stock = await service.listStock(tenantId);
    expect(stock.find((entry) => entry.batch === "EARLY")?.expiryDate).toBe("2026-01-31");
  }, 20_000);

  it("breaks equal expiry dates by receipt time", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({
      tenantId,
      warehouseId,
      itemId,
      batch: "LATER-RECEIVED",
      quantity: 5,
      expiryDate: "2026-03-01",
      createdAt: "2026-02-01T00:00:00Z",
    });
    await insertStock({
      tenantId,
      warehouseId,
      itemId,
      batch: "EARLIER-RECEIVED",
      quantity: 5,
      expiryDate: "2026-03-01",
      createdAt: "2026-01-01T00:00:00Z",
    });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 6 }]);

    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([
      { batch: "EARLIER-RECEIVED", quantity: 5 },
      { batch: "LATER-RECEIVED", quantity: 1 },
    ]);
  }, 20_000);

  it("only allocates inside the requested batch", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "A", quantity: 5, expiryDate: "2026-01-01" });
    await insertStock({ tenantId, warehouseId, itemId, batch: "B", quantity: 10, expiryDate: "2026-03-01" });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4, batch: "B" }]);

    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([{ batch: "B", quantity: 4 }]);
    const lots = await lotsFor(tenantId);
    expect(lots.find((entry) => entry.batch === "A")?.available).toBe(5);
    expect(lots.find((entry) => entry.batch === "B")?.available).toBe(6);
  }, 20_000);

  it("rolls back and reports the shortage when the batch is too small", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "SMALL", quantity: 2, expiryDate: "2026-01-01" });

    await expect(
      service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 5, batch: "SMALL" }]),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE" });

    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([]);
    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyAllocated: 0, available: 2 }]);
  }, 20_000);

  it("restores availability after release", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "RESTORE", quantity: 7, expiryDate: "2026-05-01" });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4 }]);
    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyAllocated: 4, available: 3 }]);

    await service.release(tenantId, orderId);

    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyAllocated: 0, available: 7 }]);
    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([]);
  }, 20_000);

  it("replaces the previous allocation when an order is allocated again", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "REALLOCATE", quantity: 10, expiryDate: "2026-05-01" });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 3 }]);
    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 5 }]);

    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyAllocated: 5, available: 5 }]);
    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([{ batch: "REALLOCATE", quantity: 5 }]);
  }, 20_000);

  it("commits an allocation into a physical movement", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "COMMIT", quantity: 10, expiryDate: "2026-07-01" });

    await service.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4 }]);
    await service.commit(tenantId, orderId);

    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyOnHand: 6, qtyAllocated: 0, available: 6 }]);
    await expect(allocationsFor(tenantId, orderId)).resolves.toEqual([]);
  }, 20_000);

  it("does not oversell when two orders compete for the same stock", { retry: 2 }, async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const firstOrder = randomUUID();
    const secondOrder = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "ONLY", quantity: 10, expiryDate: "2026-05-01" });

    await service.allocate(tenantId, firstOrder, warehouseId, [{ itemId, quantity: 8 }]);
    await expect(
      service.allocate(tenantId, secondOrder, warehouseId, [{ itemId, quantity: 8 }]),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE" });

    await expect(lotsFor(tenantId)).resolves.toMatchObject([{ qtyAllocated: 8, available: 2 }]);
  });

  it("lets two orders split stock across lots without deadlocking", { retry: 2 }, async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const firstOrder = randomUUID();
    const secondOrder = randomUUID();
    await insertStock({ tenantId, warehouseId, itemId, batch: "A", quantity: 6, expiryDate: "2026-01-01" });
    await insertStock({ tenantId, warehouseId, itemId, batch: "B", quantity: 6, expiryDate: "2026-02-01" });

    const results = await Promise.allSettled([
      service.allocate(tenantId, firstOrder, warehouseId, [{ itemId, quantity: 6 }]),
      service.allocate(tenantId, secondOrder, warehouseId, [{ itemId, quantity: 6 }]),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    const lots = await lotsFor(tenantId);
    expect(lots.reduce((total, entry) => total + entry.qtyAllocated, 0)).toBe(12);
    expect(lots.every((entry) => entry.available === 0)).toBe(true);
  });
});
