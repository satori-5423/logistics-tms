import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createBillingTestApp,
  createTestPool,
  deleteBillingTenantRows,
  prepareBillingDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareBillingDatabase(pool);
const tenantA = randomUUID();
const tenantB = randomUUID();

interface AuditEntry {
  action: string;
  entity: string;
  entityId: string;
  data: Record<string, unknown>;
}

const audits: AuditEntry[] = [];

const staff: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "staff",
  roles: ["staff"],
  permissions: [],
};

function makeApp(principal: Principal, tenantId = tenantA) {
  return createBillingTestApp(pool, principal, {
    tenantId,
    clock: () => new Date("2026-12-15T10:00:00.000Z"),
    ports: {
      audit: {
        record: async (input: AuditEntry) => {
          audits.push(input);
        },
      },
    },
  });
}

interface FxRateResponse {
  id: string;
  baseCurrency: string;
  quoteCurrency: string;
  rate: string;
  effectiveDate: string;
}

interface ConversionResponse {
  from: string;
  to: string;
  amount: number;
  rate: number;
  converted: number;
  asOf: string;
  effectiveDate: string;
}

let app: ReturnType<typeof makeApp>;

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  audits.length = 0;
  await deleteBillingTenantRows(pool, "fx_rate", [tenantA, tenantB]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("fx rates", () => {
  it("upserts rates with precision and records audit details", async () => {
    const created = await app.inject({
      method: "PUT",
      url: "/api/v1/billing/fx-rates",
      payload: {
        baseCurrency: "cny",
        quoteCurrency: "usd",
        rate: 7.12345678,
        effectiveDate: "2026-12-01",
      },
    });
    expect(created.statusCode).toBe(200);
    const first = created.json() as FxRateResponse;
    expect(first).toMatchObject({
      baseCurrency: "CNY",
      quoteCurrency: "USD",
      rate: "7.12345678",
      effectiveDate: "2026-12-01",
    });

    const updated = await app.inject({
      method: "PUT",
      url: "/api/v1/billing/fx-rates",
      payload: {
        baseCurrency: "CNY",
        quoteCurrency: "USD",
        rate: 7.25,
        effectiveDate: "2026-12-01",
      },
    });
    expect(updated.statusCode).toBe(200);
    const second = updated.json() as FxRateResponse;
    expect(second.id).toBe(first.id);
    expect(Number(second.rate)).toBe(7.25);

    const precise = await app.inject({
      method: "PUT",
      url: "/api/v1/billing/fx-rates",
      payload: {
        baseCurrency: "EUR",
        quoteCurrency: "USD",
        rate: 1.23456789,
        effectiveDate: "2026-12-02",
      },
    });
    expect(precise.statusCode).toBe(200);
    expect((precise.json() as FxRateResponse).rate).toBe("1.23456789");

    expect(audits).toHaveLength(3);
    expect(audits[0]).toMatchObject({
      action: "fx_rate.upsert",
      entity: "fx_rate",
      entityId: first.id,
      data: {
        baseCurrency: "CNY",
        quoteCurrency: "USD",
        rate: "7.12345678",
        effectiveDate: "2026-12-01",
      },
    });
    expect(Object.keys(audits[0]!.data).sort()).toEqual([
      "baseCurrency",
      "effectiveDate",
      "quoteCurrency",
      "rate",
    ]);
  });

  it("filters and orders fx rates per tenant", async () => {
    const seed = [
      { baseCurrency: "USD", quoteCurrency: "CNY", rate: 7.0, effectiveDate: "2026-12-01" },
      { baseCurrency: "USD", quoteCurrency: "CNY", rate: 7.2, effectiveDate: "2026-12-05" },
      { baseCurrency: "CNY", quoteCurrency: "USD", rate: 0.14, effectiveDate: "2026-12-05" },
      { baseCurrency: "EUR", quoteCurrency: "CNY", rate: 7.8, effectiveDate: "2026-12-03" },
    ];
    for (const payload of seed) {
      const response = await app.inject({ method: "PUT", url: "/api/v1/billing/fx-rates", payload });
      expect(response.statusCode).toBe(200);
    }
    await pool.query(
      `insert into billing.fx_rate
         (id, tenant_id, base_currency, quote_currency, rate, effective_date)
       values ($1, $2, 'USD', 'CNY', 8.0, '2026-12-06')`,
      [randomUUID(), tenantB],
    );

    const all = await app.inject({ method: "GET", url: "/api/v1/billing/fx-rates" });
    expect(all.statusCode).toBe(200);
    const items = (all.json() as { items: FxRateResponse[] }).items;
    expect(items.map((item) => `${item.effectiveDate}:${item.baseCurrency}/${item.quoteCurrency}`)).toEqual([
      "2026-12-05:CNY/USD",
      "2026-12-05:USD/CNY",
      "2026-12-03:EUR/CNY",
      "2026-12-01:USD/CNY",
    ]);

    const byPair = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates?base=usd&quote=cny",
    });
    const pairItems = (byPair.json() as { items: FxRateResponse[] }).items;
    expect(pairItems.map((item) => item.effectiveDate)).toEqual(["2026-12-05", "2026-12-01"]);

    const byRange = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates?from=2026-12-03&to=2026-12-05",
    });
    expect((byRange.json() as { items: FxRateResponse[] }).items).toHaveLength(3);

    const empty = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates?base=GBP",
    });
    expect(empty.statusCode).toBe(200);
    expect((empty.json() as { items: FxRateResponse[] }).items).toEqual([]);

    const badRange = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates?from=2026-12-05&to=2026-12-01",
    });
    expect(badRange.statusCode).toBe(400);
  });

  it("validates currency, rate and date on upsert", async () => {
    const cases: Array<{ payload: Record<string, unknown>; status: number }> = [
      {
        payload: {
          baseCurrency: "CNY",
          quoteCurrency: "cny",
          rate: 1,
          effectiveDate: "2026-12-01",
        },
        status: 400,
      },
      {
        payload: {
          baseCurrency: "CNY",
          quoteCurrency: "USD",
          rate: 0,
          effectiveDate: "2026-12-01",
        },
        status: 400,
      },
      {
        payload: {
          baseCurrency: "CNY",
          quoteCurrency: "USD",
          rate: 1.123456789,
          effectiveDate: "2026-12-01",
        },
        status: 400,
      },
      {
        payload: {
          baseCurrency: "CN",
          quoteCurrency: "USD",
          rate: 1,
          effectiveDate: "2026-12-01",
        },
        status: 400,
      },
      {
        payload: {
          baseCurrency: "CNY",
          quoteCurrency: "USD",
          rate: 1,
          effectiveDate: "2026-02-30",
        },
        status: 400,
      },
      {
        payload: {
          baseCurrency: "CNY",
          quoteCurrency: "USD",
          rate: 1,
          effectiveDate: "2026-2-3",
        },
        status: 400,
      },
    ];
    for (const entry of cases) {
      const response = await app.inject({
        method: "PUT",
        url: "/api/v1/billing/fx-rates",
        payload: entry.payload,
      });
      expect(response.statusCode, JSON.stringify(entry.payload)).toBe(entry.status);
    }
  });

  it("converts using the latest rate on or before asOf", async () => {
    for (const payload of [
      { baseCurrency: "CNY", quoteCurrency: "USD", rate: 0.14, effectiveDate: "2026-12-01" },
      { baseCurrency: "CNY", quoteCurrency: "USD", rate: 0.15, effectiveDate: "2026-12-10" },
    ]) {
      const response = await app.inject({ method: "PUT", url: "/api/v1/billing/fx-rates", payload });
      expect(response.statusCode).toBe(200);
    }

    const latest = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=cny&to=usd&amount=10000&asOf=2026-12-15",
    });
    expect(latest.statusCode).toBe(200);
    expect(latest.json() as ConversionResponse).toEqual({
      from: "CNY",
      to: "USD",
      amount: 10000,
      rate: 0.15,
      converted: 1500,
      asOf: "2026-12-15",
      effectiveDate: "2026-12-10",
    });

    const earlier = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=CNY&to=USD&amount=10000&asOf=2026-12-05",
    });
    expect(earlier.json()).toMatchObject({
      rate: 0.14,
      converted: 1400,
      effectiveDate: "2026-12-01",
      asOf: "2026-12-05",
    });

    const defaultAsOf = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=CNY&to=USD&amount=10",
    });
    expect(defaultAsOf.statusCode).toBe(200);
    expect(defaultAsOf.json()).toMatchObject({
      asOf: "2026-12-15",
      effectiveDate: "2026-12-10",
      converted: 2,
    });

    const identity = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=CNY&to=CNY&amount=12345&asOf=2026-12-15",
    });
    expect(identity.statusCode).toBe(200);
    expect(identity.json()).toEqual({
      from: "CNY",
      to: "CNY",
      amount: 12345,
      rate: 1,
      converted: 12345,
      asOf: "2026-12-15",
      effectiveDate: "2026-12-15",
    });

    const reverse = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=USD&to=CNY&amount=10000&asOf=2026-12-15",
    });
    expect(reverse.statusCode).toBe(404);

    const tooEarly = await app.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=CNY&to=USD&amount=10000&asOf=2026-11-30",
    });
    expect(tooEarly.statusCode).toBe(404);
  });

  it("validates conversion input and required permissions", async () => {
    for (const query of [
      "from=CNY&to=USD",
      "from=CNY&to=USD&amount=10.5",
      "from=CNY&to=USD&amount=not-a-number",
      "from=CNY&to=USD&amount=9007199254740992",
      "from=CNY&to=USD&amount=100&asOf=2026-02-30",
    ]) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/billing/fx-rates/convert?${query}`,
      });
      expect(response.statusCode, query).toBe(400);
    }

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    expect(
      (await viewerApp.inject({ method: "GET", url: "/api/v1/billing/fx-rates" })).statusCode,
    ).toBe(200);
    expect(
      (
        await viewerApp.inject({
          method: "GET",
          url: "/api/v1/billing/fx-rates/convert?from=CNY&to=CNY&amount=100",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await viewerApp.inject({
          method: "PUT",
          url: "/api/v1/billing/fx-rates",
          payload: {
            baseCurrency: "CNY",
            quoteCurrency: "USD",
            rate: 1,
            effectiveDate: "2026-12-01",
          },
        })
      ).statusCode,
    ).toBe(403);
    await viewerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    expect(
      (await outsiderApp.inject({ method: "GET", url: "/api/v1/billing/fx-rates" })).statusCode,
    ).toBe(403);
    expect(
      (
        await outsiderApp.inject({
          method: "GET",
          url: "/api/v1/billing/fx-rates/convert?from=CNY&to=CNY&amount=100",
        })
      ).statusCode,
    ).toBe(403);
    await outsiderApp.close();
  });

  it("isolates rates by tenant", async () => {
    const own = await app.inject({
      method: "PUT",
      url: "/api/v1/billing/fx-rates",
      payload: {
        baseCurrency: "CNY",
        quoteCurrency: "USD",
        rate: 0.14,
        effectiveDate: "2026-12-01",
      },
    });
    expect(own.statusCode).toBe(200);

    const otherStaff: Principal = { ...staff, userId: randomUUID(), tenantId: tenantB };
    const otherApp = makeApp(otherStaff, tenantB);
    await otherApp.ready();

    const otherList = await otherApp.inject({ method: "GET", url: "/api/v1/billing/fx-rates" });
    expect(otherList.statusCode).toBe(200);
    expect((otherList.json() as { items: FxRateResponse[] }).items).toEqual([]);

    const otherConvert = await otherApp.inject({
      method: "GET",
      url: "/api/v1/billing/fx-rates/convert?from=CNY&to=USD&amount=100&asOf=2026-12-15",
    });
    expect(otherConvert.statusCode).toBe(404);

    const otherUpsert = await otherApp.inject({
      method: "PUT",
      url: "/api/v1/billing/fx-rates",
      payload: {
        baseCurrency: "CNY",
        quoteCurrency: "USD",
        rate: 0.2,
        effectiveDate: "2026-12-01",
      },
    });
    expect(otherUpsert.statusCode).toBe(200);
    expect((otherUpsert.json() as FxRateResponse).id).not.toBe(
      (own.json() as FxRateResponse).id,
    );
    await otherApp.close();
  });
});
