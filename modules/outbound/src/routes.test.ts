import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type {
  AppConfig,
  Customer,
  Db,
  ModuleContext,
  OutboundPort,
  Permission,
  Ports,
  Principal,
  ShipmentDetail,
  ShipmentLine,
  ShipmentLineInput,
  ShipmentLineQuantityInput,
  Warehouse,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOutboundRoutes } from "./routes.ts";

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const shipmentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const orderId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const warehouseId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const itemId = "11111111-1111-4111-8111-111111111111";
const lineId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const unknownId = "99999999-9999-4999-8999-999999999999";
const now = "2026-12-09T00:00:00.000Z";

const customer: Customer = {
  id: customerId,
  code: "CUS-1",
  name: 'ACME, "North" Ltd',
  contactName: "Li, Wei",
  contactPhone: '+86 138"0000',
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

const line: ShipmentLine = {
  id: lineId,
  shipmentId,
  orderLineId: null,
  itemId,
  itemName: "Widget",
  quantity: 5,
  pickedQuantity: 0,
  packedQuantity: 0,
};

interface Calls {
  list: string[];
  get: Array<[string, string]>;
  listLines: Array<[string, string]>;
  setLines: Array<{ tenantId: string; shipmentId: string; lines: ShipmentLineInput[] }>;
  pick: Array<{ tenantId: string; shipmentId: string; lines: ShipmentLineQuantityInput[] }>;
  pack: Array<{ tenantId: string; shipmentId: string; lines: ShipmentLineQuantityInput[] }>;
  dispatch: Array<[string, string]>;
}

function createPort(): { port: OutboundPort; calls: Calls } {
  const calls: Calls = { list: [], get: [], listLines: [], setLines: [], pick: [], pack: [], dispatch: [] };
  let detail: ShipmentDetail | null = {
    id: shipmentId,
    orderId,
    warehouseId,
    status: "CREATED",
    waybillNo: null,
    createdAt: now,
    lines: [{ ...line }],
  };

  const port: OutboundPort = {
    async createShipment() {
      throw new Error("createShipment is not exercised by these tests");
    },
    async getShipment(tenant, id) {
      calls.get.push([tenant, id]);
      return detail && detail.id === id ? detail : null;
    },
    async listLines(tenant, id) {
      calls.listLines.push([tenant, id]);
      return detail && detail.id === id ? detail.lines : [];
    },
    async setShipmentLines(tenant, id, lines) {
      calls.setLines.push({ tenantId: tenant, shipmentId: id, lines });
      detail = {
        ...detail!,
        lines: lines.map((input, index) => ({
          id: index === 0 ? lineId : unknownId,
          shipmentId: id,
          orderLineId: input.orderLineId ?? null,
          itemId: input.itemId,
          itemName: input.itemName,
          quantity: input.quantity,
          pickedQuantity: 0,
          packedQuantity: 0,
        })),
      };
      return detail;
    },
    async confirmPick(tenant, id, lines) {
      calls.pick.push({ tenantId: tenant, shipmentId: id, lines });
      detail = { ...detail!, status: "PICKED" };
      return detail;
    },
    async confirmPack(tenant, id, lines) {
      calls.pack.push({ tenantId: tenant, shipmentId: id, lines });
      return detail!;
    },
    async markDispatched(tenant, id) {
      calls.dispatch.push([tenant, id]);
    },
    async markDelivered() {
      throw new Error("markDelivered is not exercised by these tests");
    },
    async list(tenant) {
      calls.list.push(tenant);
      return [];
    },
  };

  return { port, calls };
}

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  defaultTenantId: tenantId,
  defaultTenantSlug: "demo",
  corsOrigins: [],
  publicTrackingEnabled: false,
};

function createContext(port: OutboundPort): ModuleContext {
  const orders = {
    getOrderCustomer: async () => customerId,
    getShipmentMetrics: async () => null,
  } as unknown as Ports["orders"];
  const mdm = {
    getCustomer: async () => customer,
    getWarehouse: async () => warehouse,
  } as unknown as Ports["mdm"];

  return {
    db: {} as Db,
    events: { publish: async () => undefined },
    clock: { now: () => new Date(now) },
    config,
    ports: { outbound: port, orders, mdm } as unknown as Ports,
  };
}

function principalWith(permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(permissions: Permission[] = ["warehouse:read", "warehouse:write"]) {
  const { port, calls } = createPort();
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const principal = principalWith(permissions);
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
    const message = error instanceof Error ? error.message : "unknown error";
    reply.status(status).send({
      error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message },
    });
  });
  registerOutboundRoutes(app, createContext(port));
  await app.ready();
  return { app, calls };
}

describe("outbound routes", () => {
  it("returns a shipment with its lines", async () => {
    const { app, calls } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipmentId}` });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: shipmentId, status: "CREATED", lines: [{ id: lineId }] });
      expect(calls.get).toEqual([[tenantId, shipmentId]]);
    } finally {
      await app.close();
    }
  });

  it("returns 404 for an unknown shipment", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${unknownId}` });

      expect(response.statusCode).toBe(404);
      expect(response.json().error).toMatchObject({ code: "NOT_FOUND", message: "shipment not found" });
    } finally {
      await app.close();
    }
  });

  it("lists shipment lines", async () => {
    const { app, calls } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipmentId}/lines` });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ items: [line] });
      expect(calls.listLines).toEqual([[tenantId, shipmentId]]);
    } finally {
      await app.close();
    }
  });

  it("returns 404 when listing lines of an unknown shipment", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${unknownId}/lines` });

      expect(response.statusCode).toBe(404);
      expect(response.json().error).toMatchObject({ code: "NOT_FOUND", message: "shipment not found" });
    } finally {
      await app.close();
    }
  });

  it("replaces shipment lines and returns the detail", async () => {
    const { app, calls } = await buildApp();
    try {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/shipments/${shipmentId}/lines`,
        payload: {
          lines: [
            { orderLineId: unknownId, itemId, itemName: "Widget", quantity: 3 },
            { itemId, itemName: "Gadget", quantity: 1 },
          ],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        id: shipmentId,
        lines: [
          { id: lineId, orderLineId: unknownId, itemName: "Widget", quantity: 3 },
          { itemName: "Gadget", quantity: 1 },
        ],
      });
      expect(calls.setLines[0]).toMatchObject({ tenantId, shipmentId });
      expect(calls.setLines[0]?.lines).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it("rejects an empty line set", async () => {
    const { app, calls } = await buildApp();
    try {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/shipments/${shipmentId}/lines`,
        payload: { lines: [] },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_FAILED");
      expect(calls.setLines).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("confirms picking and packing quantities", async () => {
    const { app, calls } = await buildApp();
    try {
      const pick = await app.inject({
        method: "POST",
        url: `/api/v1/shipments/${shipmentId}/pick`,
        payload: { lines: [{ lineId, quantity: 5 }] },
      });
      expect(pick.statusCode).toBe(200);
      expect(pick.json()).toMatchObject({ status: "PICKED" });

      const pack = await app.inject({
        method: "POST",
        url: `/api/v1/shipments/${shipmentId}/pack`,
        payload: { lines: [{ lineId, quantity: 5 }] },
      });
      expect(pack.statusCode).toBe(200);

      expect(calls.pick).toEqual([{ tenantId, shipmentId, lines: [{ lineId, quantity: 5 }] }]);
      expect(calls.pack).toEqual([{ tenantId, shipmentId, lines: [{ lineId, quantity: 5 }] }]);
    } finally {
      await app.close();
    }
  });

  it("rejects pick and pack bodies without lines", async () => {
    const { app, calls } = await buildApp();
    try {
      for (const action of ["pick", "pack"]) {
        const response = await app.inject({
          method: "POST",
          url: `/api/v1/shipments/${shipmentId}/${action}`,
          payload: { lines: [] },
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe("VALIDATION_FAILED");
      }
      expect(calls.pick).toHaveLength(0);
      expect(calls.pack).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("dispatches and lists shipments", async () => {
    const { app, calls } = await buildApp();
    try {
      const dispatch = await app.inject({
        method: "POST",
        url: `/api/v1/shipments/${shipmentId}/dispatch`,
      });
      expect(dispatch.statusCode).toBe(200);
      expect(dispatch.json()).toEqual({ ok: true });
      expect(calls.dispatch).toEqual([[tenantId, shipmentId]]);

      const list = await app.inject({ method: "GET", url: "/api/v1/shipments" });
      expect(list.statusCode).toBe(200);
      expect(list.json()).toEqual({ items: [] });
      expect(calls.list).toEqual([tenantId]);
    } finally {
      await app.close();
    }
  });

  it("returns a handover manifest with customer and warehouse data", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipmentId}/handover` });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        shipmentId,
        orderId,
        waybillNo: null,
        status: "CREATED",
        recipient: {
          id: customerId,
          name: 'ACME, "North" Ltd',
          contactName: "Li, Wei",
          contactPhone: '+86 138"0000',
          city: "Shanghai",
        },
        warehouse: { id: warehouseId, name: "Shanghai DC", address: "123 Dock Road" },
        lines: [{ lineId, itemName: "Widget", quantity: 5, pickedQuantity: 0, packedQuantity: 0 }],
        totals: { lineCount: 1, quantity: 5, pickedQuantity: 0, packedQuantity: 0 },
      });
    } finally {
      await app.close();
    }
  });

  it("returns 404 for the handover of an unknown shipment", async () => {
    const { app } = await buildApp();
    try {
      const json = await app.inject({ method: "GET", url: `/api/v1/shipments/${unknownId}/handover` });
      expect(json.statusCode).toBe(404);
      expect(json.json().error).toMatchObject({ code: "NOT_FOUND", message: "shipment not found" });

      const csv = await app.inject({ method: "GET", url: `/api/v1/shipments/${unknownId}/handover.csv` });
      expect(csv.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("downloads a BOM-prefixed, escaped handover CSV", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({ method: "GET", url: `/api/v1/shipments/${shipmentId}/handover.csv` });

      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(response.headers["content-disposition"]).toBe(`attachment; filename="handover-${shipmentId}.csv"`);
      expect(response.body.startsWith("\uFEFF")).toBe(true);
      expect(response.body).toContain('"ACME, ""North"" Ltd"');
      expect(response.body).toContain('"Li, Wei"');
      expect(response.body).toContain('"\'+86 138""0000"');
      expect(response.body.replace(/^\uFEFF/, "").split("\r\n")[0]).toBe(
        "shipmentId,orderId,waybillNo,status,customerName,contactName,contactPhone,city,warehouseName,itemName,quantity,pickedQuantity,packedQuantity",
      );
    } finally {
      await app.close();
    }
  });

  it("requires warehouse:write for every mutation", async () => {
    const { app, calls } = await buildApp(["warehouse:read"]);
    try {
      const requests = [
        { method: "PUT" as const, url: `/api/v1/shipments/${shipmentId}/lines`, payload: { lines: [{ itemId, itemName: "Widget", quantity: 1 }] } },
        { method: "POST" as const, url: `/api/v1/shipments/${shipmentId}/pick`, payload: { lines: [{ lineId, quantity: 1 }] } },
        { method: "POST" as const, url: `/api/v1/shipments/${shipmentId}/pack`, payload: { lines: [{ lineId, quantity: 1 }] } },
        { method: "POST" as const, url: `/api/v1/shipments/${shipmentId}/dispatch` },
      ];

      for (const request of requests) {
        const response = await app.inject(request);
        expect(response.statusCode).toBe(403);
        expect(response.json().error).toMatchObject({ code: "FORBIDDEN", message: "missing permission: warehouse:write" });
      }
      expect(calls.setLines).toHaveLength(0);
      expect(calls.pick).toHaveLength(0);
      expect(calls.pack).toHaveLength(0);
      expect(calls.dispatch).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});
