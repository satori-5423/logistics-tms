import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Clock, ReferencePort } from "@logistics/contracts";
import { OutboxEventBus } from "@logistics/module-platform";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { StatementService } from "./statement-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const platformMigrationsDir = fileURLToPath(new URL("../../platform/db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const file of readdirSync(platformMigrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      await client.query(readFileSync(join(platformMigrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(
      `billing statement integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
let invoiceSequence = 0;
const reference: ReferencePort = {
  next: async () => {
    invoiceSequence += 1;
    return invoiceSequence;
  },
};
const clock: Clock = { now: () => new Date("2026-12-09T10:00:00.000Z") };
const service = new StatementService(pool, reference, clock);

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from platform.outbox where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.invoice where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.statement where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

interface ChargeSeed {
  tenantId: string;
  customerId: string | null;
  amount: number;
  createdAt: string;
  currency?: string;
  description?: string;
  waybillNo?: string | null;
  orderId?: string;
}

async function insertCharge(seed: ChargeSeed): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      seed.tenantId,
      seed.customerId,
      seed.orderId ?? randomUUID(),
      seed.waybillNo ?? null,
      seed.description ?? "Freight charge",
      seed.amount,
      seed.currency ?? "CNY",
      seed.createdAt,
    ],
  );
  return id;
}

describe.skipIf(!databaseReady)("StatementService", () => {
  it("generates a statement with only matching customer, period and currency charges", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const otherCustomer = randomUUID();

    await insertCharge({ tenantId, customerId, amount: 1000, createdAt: "2026-12-01T12:00:00.000Z" });
    await insertCharge({ tenantId, customerId, amount: 2500, createdAt: "2026-12-31T12:00:00.000Z" });
    await insertCharge({
      tenantId,
      customerId,
      amount: 500,
      currency: "USD",
      createdAt: "2026-12-15T12:00:00.000Z",
    });
    await insertCharge({ tenantId, customerId, amount: 999, createdAt: "2026-11-30T12:00:00.000Z" });
    await insertCharge({ tenantId, customerId, amount: 777, createdAt: "2027-01-01T12:00:00.000Z" });
    await insertCharge({ tenantId, customerId: otherCustomer, amount: 300, createdAt: "2026-12-10T12:00:00.000Z" });

    const statement = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });

    expect(statement.status).toBe("DRAFT");
    expect(statement.lockedAt).toBeNull();
    expect(statement.chargeCount).toBe(2);
    expect(statement.totalAmount).toEqual({ amount: 3500, currency: "CNY" });
    expect(statement.lines).toHaveLength(2);
    expect(statement.lines.map((line) => line.amount.amount).sort((a, b) => a - b)).toEqual([1000, 2500]);
  });

  it("refreshes a draft statement when new charges arrive", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({ tenantId, customerId, amount: 1000, createdAt: "2026-12-02T12:00:00.000Z" });

    const first = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    await insertCharge({ tenantId, customerId, amount: 2000, createdAt: "2026-12-03T12:00:00.000Z" });
    const second = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });

    expect(second.id).toBe(first.id);
    expect(second.chargeCount).toBe(2);
    expect(second.totalAmount.amount).toBe(3000);
    expect(second.lines).toHaveLength(2);
  });

  it("locks a statement and refuses to regenerate it", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({ tenantId, customerId, amount: 1200, createdAt: "2026-12-04T12:00:00.000Z" });

    const draft = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    const locked = await service.lock(tenantId, draft.id);
    expect(locked?.status).toBe("LOCKED");
    expect(locked?.lockedAt).not.toBeNull();

    const again = await service.lock(tenantId, draft.id);
    expect(again?.status).toBe("LOCKED");

    await expect(
      service.generate(tenantId, {
        customerId,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses to lock a statement whose charges are already locked elsewhere", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({ tenantId, customerId, amount: 800, createdAt: "2026-12-10T12:00:00.000Z" });

    const first = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-15",
    });
    const second = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-10",
      periodEnd: "2026-12-20",
    });

    await service.lock(tenantId, first.id);
    await expect(service.lock(tenantId, second.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("issues one invoice from a locked statement and returns it idempotently", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({ tenantId, customerId, amount: 4200, createdAt: "2026-12-05T12:00:00.000Z" });

    const statement = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    await expect(service.createInvoice(tenantId, statement.id)).rejects.toMatchObject({
      code: "UNPROCESSABLE",
    });

    await service.lock(tenantId, statement.id);
    const invoice = await service.createInvoice(tenantId, statement.id);
    expect(invoice.invoiceNo).toMatch(/^INV-2026-\d{6}$/);
    expect(invoice.statementId).toBe(statement.id);
    expect(invoice.customerId).toBe(customerId);
    expect(invoice.totalAmount).toEqual({ amount: 4200, currency: "CNY" });

    const again = await service.createInvoice(tenantId, statement.id);
    expect(again.id).toBe(invoice.id);

    const detail = await service.getInvoice(tenantId, invoice.id);
    expect(detail?.lines).toHaveLength(1);
    expect(detail?.lines[0]?.orderId).toBeTruthy();
  });

  it("exports statement and invoice CSV with escaped descriptions", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({
      tenantId,
      customerId,
      amount: 3500,
      createdAt: "2026-12-06T12:00:00.000Z",
      description: 'Freight, "priority"',
      waybillNo: "WB-2026-000001",
    });

    const statement = await service.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    const statementNo = await service.statementNumber(tenantId, statement.id);
    expect(statementNo).toMatch(/^ST-2026-\d{6}$/);
    const csv = await service.exportStatementCsv(tenantId, statement.id);
    expect(csv).toContain("Statement No.,Customer,Period start");
    expect(csv).toContain(statementNo!);
    expect(csv).toContain('"Freight, ""priority"""');
    expect(csv).toContain("35.00,CNY");

    await service.lock(tenantId, statement.id);
    const invoice = await service.createInvoice(tenantId, statement.id);
    expect(await service.invoiceStatementNumber(tenantId, invoice.id)).toBe(statementNo);
    const invoiceFile = await service.exportInvoiceCsv(tenantId, invoice.id);
    expect(invoiceFile).toContain("Invoice No.,Statement No.,Customer");
    expect(invoiceFile).toContain(invoice.invoiceNo);
    expect(invoiceFile).toContain(statementNo!);
    expect(invoiceFile).toContain("WB-2026-000001");
  });

  it("lists statements by customer and status", async () => {
    const tenantId = newTenant();
    const customerA = randomUUID();
    const customerB = randomUUID();
    await insertCharge({ tenantId, customerId: customerA, amount: 100, createdAt: "2026-12-02T12:00:00.000Z" });
    await insertCharge({ tenantId, customerId: customerB, amount: 200, createdAt: "2026-12-02T12:00:00.000Z" });

    const draft = await service.generate(tenantId, {
      customerId: customerA,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    await service.generate(tenantId, {
      customerId: customerB,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    await service.lock(tenantId, draft.id);

    const onlyA = await service.list(tenantId, { customerId: customerA });
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0]?.customerId).toBe(customerA);

    const locked = await service.list(tenantId, { status: "LOCKED" });
    expect(locked.map((statement) => statement.id)).toContain(draft.id);
  });

  it("backfills a charge with no customer from the waybill before generating", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({
      tenantId,
      customerId: null,
      amount: 5000,
      createdAt: "2026-12-08T12:00:00.000Z",
      waybillNo: "WB-2026-000001",
    });

    const resolving = new StatementService(pool, reference, clock, async (_tenant, charge) =>
      charge.waybillNo === "WB-2026-000001"
        ? {
            customerId,
            originCity: "Shanghai",
            destinationCity: "Beijing",
            carrierId: randomUUID(),
            carrierName: "Carrier A",
          }
        : null,
    );

    const statement = await resolving.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    expect(statement.chargeCount).toBe(1);
    expect(statement.totalAmount).toEqual({ amount: 5000, currency: "CNY" });

    const { rows } = await pool.query<{
      customer_id: string;
      origin_city: string;
      destination_city: string;
      carrier_name: string;
    }>(
      `select customer_id, origin_city, destination_city, carrier_name
         from billing.charge where tenant_id = $1 and waybill_no = $2`,
      [tenantId, "WB-2026-000001"],
    );
    expect(rows[0]?.customer_id).toBe(customerId);
    expect(rows[0]?.origin_city).toBe("Shanghai");
    expect(rows[0]?.destination_city).toBe("Beijing");
    expect(rows[0]?.carrier_name).toBe("Carrier A");

    const { rows: margin } = await pool.query<{ revenue_amount: number; charge_count: number }>(
      `select revenue_amount, charge_count from billing.margin_daily
        where tenant_id = $1 and customer_id = $2`,
      [tenantId, customerId],
    );
    expect(margin[0]?.revenue_amount).toBe(5000);
    expect(margin[0]?.charge_count).toBe(1);
  });

  it("backfills a charge without a waybill from its order customer", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const chargeId = await insertCharge({
      tenantId,
      customerId: null,
      orderId,
      amount: 5000,
      createdAt: "2026-12-08T12:00:00.000Z",
      waybillNo: null,
    });

    const events = new OutboxEventBus();
    const resolving = new StatementService(
      pool,
      reference,
      clock,
      async (_tenant, charge) =>
        charge.orderId === orderId
          ? {
              customerId,
              originCity: null,
              destinationCity: null,
              carrierId: null,
              carrierName: null,
            }
          : null,
      events,
    );

    const statement = await resolving.generate(tenantId, {
      customerId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
    });
    expect(statement.chargeCount).toBe(1);
    expect(statement.totalAmount).toEqual({ amount: 5000, currency: "CNY" });

    const { rows } = await pool.query<{ customer_id: string }>(
      `select customer_id from billing.charge where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    expect(rows[0]?.customer_id).toBe(customerId);

    const { rows: outbox } = await pool.query<{
      payload: { chargeId: string; orderId: string; amount: number; currency: string };
    }>(`select payload from platform.outbox where tenant_id = $1 and name = 'charge.created'`, [
      tenantId,
    ]);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payload).toMatchObject({
      chargeId,
      orderId,
      amount: 5000,
      currency: "CNY",
    });
  });

  it("refuses to generate when an unassigned charge cannot be resolved", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({
      tenantId,
      customerId: null,
      amount: 5000,
      createdAt: "2026-12-08T12:00:00.000Z",
      waybillNo: "WB-UNKNOWN",
    });

    const unresolvable = new StatementService(pool, reference, clock, async () => null);
    await expect(
      unresolvable.generate(tenantId, {
        customerId,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
      }),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE" });

    const { rows } = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.statement where tenant_id = $1`,
      [tenantId],
    );
    expect(rows[0]?.count).toBe(0);
  });
});
