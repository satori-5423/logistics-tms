import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Money } from "@logistics/contracts";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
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

function money(amount: number, currency = "CNY"): Money {
  return { amount, currency };
}

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(
      `billing rate-card integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const repository = new RateRepository(pool);
const rates = new RateService(repository);
const billing = new BillingService(pool, { publish: async () => undefined });

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.rate_card where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("rate cards", () => {
  it("stores cards and their rules and lists them for administration", async () => {
    const tenantId = newTenant();
    const card = await rates.createCard(tenantId, {
      name: "East China contract",
      customerId: randomUUID(),
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-12-31",
    });
    await rates.createRule(tenantId, {
      rateCardId: card.id,
      name: "Shanghai to Beijing by weight",
      basis: "WEIGHT",
      unitPrice: money(1500),
      minimumCharge: money(5000),
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });
    await rates.createRule(tenantId, {
      rateCardId: card.id,
      name: "Flat fallback",
      basis: "FLAT",
      unitPrice: money(8000),
      minimumCharge: money(8000),
    });

    const cards = await rates.listCards(tenantId);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.id).toBe(card.id);
    expect(cards[0]?.effectiveFrom).toBe("2026-01-01");
    expect(cards[0]?.customerId).toBe(card.customerId);

    const rules = await rates.listRules(tenantId, card.id);
    expect(rules).toHaveLength(2);
    expect(rules.map((rule) => rule.basis).sort()).toEqual(["FLAT", "WEIGHT"]);
    expect(rules.find((rule) => rule.basis === "WEIGHT")?.unitPrice).toEqual(money(1500));
  });

  it("quotes using the applicable customer card, route and minimum charge", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const card = await rates.createCard(tenantId, { name: "Contract", customerId });
    const rule = await rates.createRule(tenantId, {
      rateCardId: card.id,
      name: "Shanghai to Beijing",
      basis: "WEIGHT",
      unitPrice: money(1500),
      minimumCharge: money(5000),
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });

    const quote = await rates.quote(
      tenantId,
      {
        customerId,
        originCity: "shanghai",
        destinationCity: "BEIJING",
        weightKg: 2,
      },
      "2026-12-09",
    );

    expect(quote).not.toBeNull();
    expect(quote?.rateCardId).toBe(card.id);
    expect(quote?.rateRuleId).toBe(rule.id);
    expect(quote?.computedAmount).toEqual(money(3000));
    expect(quote?.minimumApplied).toBe(true);
    expect(quote?.amount).toEqual(money(5000));
  });

  it("ignores cards outside their effective window and cards of other customers", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();

    const expired = await rates.createCard(tenantId, {
      name: "Expired",
      customerId,
      effectiveTo: "2026-01-01",
    });
    await rates.createRule(tenantId, {
      rateCardId: expired.id,
      name: "Old",
      basis: "FLAT",
      unitPrice: money(1000),
      minimumCharge: money(1000),
    });

    const other = await rates.createCard(tenantId, {
      name: "Other",
      customerId: randomUUID(),
    });
    await rates.createRule(tenantId, {
      rateCardId: other.id,
      name: "Other",
      basis: "FLAT",
      unitPrice: money(1000),
      minimumCharge: money(1000),
    });

    const quote = await rates.quote(
      tenantId,
      { customerId, weightKg: 1, volumeM3: 1, pieces: 1 },
      "2026-12-09",
    );
    expect(quote).toBeNull();
  });

  it("updates card fields, rule prices and active flags", async () => {
    const tenantId = newTenant();
    const card = await rates.createCard(tenantId, { name: "Before" });
    const rule = await rates.createRule(tenantId, {
      rateCardId: card.id,
      name: "Before",
      basis: "PIECE",
      unitPrice: money(100),
      minimumCharge: money(0),
    });

    const updatedCard = await rates.updateCard(tenantId, card.id, {
      name: "After",
      active: false,
    });
    expect(updatedCard?.name).toBe("After");
    expect(updatedCard?.active).toBe(false);

    const updatedRule = await rates.updateRule(tenantId, rule.id, {
      unitPrice: money(250),
      active: false,
    });
    expect(updatedRule?.unitPrice).toEqual(money(250));
    expect(updatedRule?.minimumCharge).toEqual(money(0));
    expect(updatedRule?.active).toBe(false);
  });

  it("rejects a rate rule whose prices use different currencies", async () => {
    const tenantId = newTenant();
    const card = await rates.createCard(tenantId, { name: "Currency" });
    await expect(
      rates.createRule(tenantId, {
        rateCardId: card.id,
        name: "Mixed",
        basis: "FLAT",
        unitPrice: money(100, "CNY"),
        minimumCharge: money(100, "USD"),
      }),
    ).rejects.toThrow(/same currency/);
  });
});

describe.skipIf(!databaseReady)("charge pricing snapshot", () => {
  it("stores rule traceability and tolerates a redelivered event", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const cardId = randomUUID();
    const ruleId = randomUUID();

    const charge = {
      tenantId,
      customerId,
      orderId,
      waybillNo: "WB-2026-000001",
      description: "Freight charge",
      amount: money(15750),
      rateCardId: cardId,
      rateRuleId: ruleId,
      basis: "WEIGHT" as const,
      billableQuantity: 10.5,
      unitPrice: 1500,
      minimumApplied: false,
    };

    await billing.createCharge(charge);
    await billing.createCharge(charge);

    const { rows } = await pool.query<{
      amount: number;
      currency: string;
      rate_card_id: string;
      rate_rule_id: string;
      basis: string;
      billable_quantity: string;
      unit_price: number;
      minimum_applied: boolean;
    }>(
      `select amount, currency, rate_card_id, rate_rule_id, basis,
              billable_quantity, unit_price, minimum_applied
         from billing.charge
        where tenant_id = $1 and order_id = $2 and charge_key = 'FREIGHT'`,
      [tenantId, orderId],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.amount).toBe(15750);
    expect(rows[0]?.currency).toBe("CNY");
    expect(rows[0]?.rate_card_id).toBe(cardId);
    expect(rows[0]?.rate_rule_id).toBe(ruleId);
    expect(rows[0]?.basis).toBe("WEIGHT");
    expect(Number(rows[0]?.billable_quantity)).toBe(10.5);
    expect(rows[0]?.unit_price).toBe(1500);
    expect(rows[0]?.minimum_applied).toBe(false);

    const listed = await billing.list(tenantId);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.rateCardId).toBe(cardId);
    expect(listed[0]?.rateRuleId).toBe(ruleId);
    expect(listed[0]?.basis).toBe("WEIGHT");
    expect(listed[0]?.billableQuantity).toBe(10.5);
    expect(listed[0]?.unitPrice).toEqual(money(1500));
    expect(listed[0]?.minimumApplied).toBe(false);
  });
});
