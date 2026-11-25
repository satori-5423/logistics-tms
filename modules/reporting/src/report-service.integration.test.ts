import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReportService } from "./report-service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("ReportService", () => {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const service = new ReportService(pool);
  const tenantId = randomUUID();
  const customerId = randomUUID();
  const otherCustomerId = randomUUID();

  beforeAll(async () => {
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }

    const order = (
      id: string,
      customer: string,
      created: string,
      shipped: string | null,
      delivered: string | null,
      route: [string, string] | null,
    ) => ({
      id,
      customer,
      created,
      shipped,
      delivered,
      route,
    });
    const orders = [
      order("11111111-1111-4111-8111-111111111111", customerId, "2026-12-01T02:00:00Z", "2026-12-01T12:00:00Z", "2026-12-02T03:00:00Z", ["Shanghai", "Osaka"]),
      order("22222222-2222-4222-8222-222222222222", customerId, "2026-12-01T05:00:00Z", "2026-12-02T05:00:00Z", null, ["Shanghai", "Osaka"]),
      order("33333333-3333-4333-8333-333333333333", otherCustomerId, "2026-12-02T05:00:00Z", "2026-12-02T07:00:00Z", "2026-12-02T09:00:00Z", ["Ningbo", "Tokyo"]),
    ];
    for (const entry of orders) {
      await pool.query(
        `insert into reporting.order_fact
           (tenant_id, order_id, customer_id, reference, warehouse_id, created_at,
            shipped_at, delivered_at, origin_city, destination_city)
         values ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8::timestamptz, $9, $10)`,
        [
          tenantId,
          entry.id,
          entry.customer,
          `ORD-${entry.id.slice(0, 4)}`,
          randomUUID(),
          entry.created,
          entry.shipped,
          entry.delivered,
          entry.route?.[0] ?? null,
          entry.route?.[1] ?? null,
        ],
      );
    }
    await pool.query(
      `update reporting.order_fact
          set promised_date = '2026-12-02'
        where tenant_id = $1 and delivered_at is not null`,
      [tenantId],
    );
    await pool.query(
      `update reporting.order_fact
          set exception_count = 1
        where tenant_id = $1 and order_id = $2`,
      [tenantId, orders[2]!.id],
    );
    await pool.query(
      `insert into reporting.revenue_fact (tenant_id, charge_id, order_id, amount, currency, occurred_at)
       values ($1, $2, $3, 1250, 'CNY', $4::timestamptz), ($1, $5, $6, 800, 'CNY', $4::timestamptz)`,
      [tenantId, randomUUID(), orders[0]!.id, "2026-12-02T03:00:00Z", randomUUID(), orders[2]!.id],
    );
  });

  afterAll(async () => {
    await pool.query("delete from reporting.revenue_fact where tenant_id = $1", [tenantId]);
    await pool.query("delete from reporting.order_fact where tenant_id = $1", [tenantId]);
    await pool.end();
  });

  it("groups orders and revenue by customer", async () => {
    const rows = await service.summary(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
    });
    const mine = rows.find((row) => row.key === customerId);
    expect(mine).toMatchObject({
      orderCount: 2,
      deliveredCount: 1,
      cancelledCount: 0,
      revenueAmount: 1250,
      currency: "CNY",
    });
    expect(rows.find((row) => row.key === otherCustomerId)?.revenueAmount).toBe(800);
  });

  it("groups by route and day", async () => {
    const byRoute = await service.summary(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "route",
    });
    expect(byRoute.find((row) => row.key === "Shanghai -> Osaka")?.orderCount).toBe(2);

    const byDay = await service.summary(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "day",
    });
    expect(byDay.find((row) => row.key === "2026-12-01")?.orderCount).toBe(2);
    expect(byDay.find((row) => row.key === "2026-12-02")?.orderCount).toBe(1);
  });

  it("excludes orders outside the requested range", async () => {
    const rows = await service.summary(tenantId, {
      from: "2026-12-02",
      to: "2026-12-02",
      groupBy: "customer",
    });
    expect(rows.find((row) => row.key === customerId)).toBeUndefined();
    expect(rows.find((row) => row.key === otherCustomerId)?.orderCount).toBe(1);
  });

  it("reports operational counts and average hours by customer", async () => {
    const rows = await service.operations(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
    });
    expect(rows.find((row) => row.key === customerId)).toMatchObject({
      orderCount: 2,
      shippedCount: 2,
      deliveredCount: 1,
      cancelledCount: 0,
      avgShipHours: 17,
      avgDeliveryHours: 25,
    });
    expect(rows.find((row) => row.key === otherCustomerId)).toMatchObject({
      orderCount: 1,
      shippedCount: 1,
      deliveredCount: 1,
      avgShipHours: 2,
      avgDeliveryHours: 4,
    });
  });

  it("filters reports to one customer", async () => {
    const summary = await service.summary(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
      customerId,
    });
    expect(summary.map((row) => row.key)).toEqual([customerId]);

    const operations = await service.operations(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
      customerId,
    });
    expect(operations.map((row) => row.key)).toEqual([customerId]);

    const kpi = await service.kpi(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
      customerId,
    });
    expect(kpi.map((row) => row.key)).toEqual([customerId]);
  });

  it("reports OTIF and perfect order rates using the promised delivery date", async () => {
    const rows = await service.kpi(tenantId, {
      from: "2026-12-01",
      to: "2026-12-31",
      groupBy: "customer",
    });
    expect(rows.find((row) => row.key === customerId)).toMatchObject({
      orderCount: 2,
      deliveredCount: 1,
      promisedDeliveredCount: 1,
      onTimeDeliveredCount: 1,
      perfectOrderCount: 1,
      exceptionCount: 0,
      otifRate: 1,
      perfectOrderRate: 1,
      exceptionRate: 0,
    });
    expect(rows.find((row) => row.key === otherCustomerId)).toMatchObject({
      orderCount: 1,
      deliveredCount: 1,
      promisedDeliveredCount: 1,
      onTimeDeliveredCount: 1,
      perfectOrderCount: 0,
      exceptionCount: 1,
      otifRate: 1,
      perfectOrderRate: 0,
      exceptionRate: 1,
    });
  });
});
