import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Carrier, CreateWaybillInput, DomainEventInput, MdmPort } from "@logistics/contracts";
import {
  createTestPool,
  deleteTransportTenantData,
  describeWithDb,
  prepareTransportDatabase,
} from "./test-support.ts";
import { WaybillService } from "./waybill-service.ts";

const carrier: Carrier = {
  id: randomUUID(),
  code: "HAZ",
  name: "Hazmat Carrier",
  serviceLevel: "STANDARD",
  active: true,
};

describeWithDb("dangerous goods waybills", () => {
  const tenantId = randomUUID();
  let pool: Pool;
  let qualified: boolean;
  let qualificationCalls: Array<{ tenantId: string; carrierId: string; type: string }>;
  let published: DomainEventInput[];
  let sequence: number;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);
  });

  beforeEach(() => {
    qualified = false;
    qualificationCalls = [];
    published = [];
    sequence = 0;
  });

  afterEach(async () => {
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  function mdmPort(withQualification: boolean): MdmPort {
    return {
      getCustomer: async () => null,
      getWarehouse: async () => null,
      getItem: async () => null,
      getItemBySku: async () => null,
      getDefaultCarrier: async () => carrier,
      getCarrier: async (_tenantId, carrierId) => (carrierId === carrier.id ? carrier : null),
      getActiveCarrierContract: async () => null,
      ...(withQualification
        ? {
            hasActiveCarrierQualification: async (tenantId: string, carrierId: string, type: string) => {
              qualificationCalls.push({ tenantId, carrierId, type });
              return qualified;
            },
          }
        : {}),
      quoteCarrierRates: async () => [],
      itemNames: async () => new Map(),
      customerNames: async () => new Map(),
      warehouseNames: async () => new Map(),
    };
  }

  function service(withQualification = true): WaybillService {
    return new WaybillService(
      pool,
      { next: async () => ++sequence },
      { publish: async (_db, event) => void published.push(event) },
      mdmPort(withQualification),
    );
  }

  function createInput(orderId: string, dangerousGoods?: boolean): Parameters<WaybillService["createWaybill"]>[0] {
    const payload: CreateWaybillInput = {
      orderId,
      customerId: randomUUID(),
      originCity: "Shanghai",
      destinationCity: "Beijing",
      carrierId: carrier.id,
      carrierName: carrier.name,
      ...(dangerousGoods === undefined ? {} : { dangerousGoods }),
    };
    return { tenantId, payload };
  }

  async function rowsOf(orderId: string): Promise<Array<{ dangerous_goods: boolean; carrier_id: string }>> {
    const { rows } = await pool.query<{ dangerous_goods: boolean; carrier_id: string }>(
      `select dangerous_goods, carrier_id from transport.waybill where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    return rows;
  }

  it("creates a dangerous goods waybill when the carrier is HAZMAT qualified", async () => {
    qualified = true;
    const orderId = randomUUID();
    const waybill = await service().createWaybill(createInput(orderId, true));

    expect(waybill.dangerousGoods).toBe(true);
    const rows = await rowsOf(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ dangerous_goods: true, carrier_id: carrier.id });
    expect(qualificationCalls).toEqual([{ tenantId, carrierId: carrier.id, type: "HAZMAT" }]);
    expect(published.map((event) => event.name)).toEqual(["waybill.created"]);
  });

  it("rejects dangerous goods when the carrier is not qualified and inserts nothing", async () => {
    qualified = false;
    const orderId = randomUUID();

    await expect(service().createWaybill(createInput(orderId, true))).rejects.toMatchObject({
      code: "UNPROCESSABLE",
      message: "carrier is not qualified for dangerous goods",
    });

    expect(qualificationCalls).toHaveLength(1);
    expect(await rowsOf(orderId)).toEqual([]);
    expect(published).toEqual([]);
  });

  it("rejects dangerous goods when the qualification port is missing", async () => {
    qualified = true;
    const orderId = randomUUID();

    await expect(service(false).createWaybill(createInput(orderId, true))).rejects.toMatchObject({
      code: "UNPROCESSABLE",
      message: "carrier is not qualified for dangerous goods",
    });

    expect(await rowsOf(orderId)).toEqual([]);
    expect(published).toEqual([]);
  });

  it("allows non-dangerous waybills without checking qualifications", async () => {
    qualified = false;
    const waybillService = service();

    const unspecified = await waybillService.createWaybill(createInput(randomUUID()));
    expect(unspecified.dangerousGoods).toBe(false);

    const explicitFalse = await waybillService.createWaybill(createInput(randomUUID(), false));
    expect(explicitFalse.dangerousGoods).toBe(false);

    expect(qualificationCalls).toEqual([]);
    expect((await rowsOf(unspecified.orderId))[0]?.dangerous_goods).toBe(false);
    expect((await rowsOf(explicitFalse.orderId))[0]?.dangerous_goods).toBe(false);
  });

  it("returns the existing waybill on replay and keeps its dangerous goods flag", async () => {
    qualified = true;
    const waybillService = service();
    const orderId = randomUUID();
    const created = await waybillService.createWaybill(createInput(orderId, true));
    expect(created.dangerousGoods).toBe(true);

    // Replaying after qualification is gone must still return the existing row.
    qualified = false;
    qualificationCalls = [];
    const replayed = await waybillService.createWaybill(createInput(orderId, true));
    expect(replayed.id).toBe(created.id);
    expect(replayed.dangerousGoods).toBe(true);
    expect(qualificationCalls).toEqual([]);
    expect(await rowsOf(orderId)).toHaveLength(1);
  });

  it("keeps a false flag when a non-dangerous waybill is replayed as dangerous", async () => {
    qualified = true;
    const waybillService = service();
    const orderId = randomUUID();
    const created = await waybillService.createWaybill(createInput(orderId));
    expect(created.dangerousGoods).toBe(false);

    const replayed = await waybillService.createWaybill(createInput(orderId, true));
    expect(replayed.id).toBe(created.id);
    expect(replayed.dangerousGoods).toBe(false);
    expect(qualificationCalls).toEqual([]);
    expect(await rowsOf(orderId)).toHaveLength(1);
  });
});
