import { existsSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AppConfig, Db, Ports } from "@logistics/contracts";
import { EVENT_NAMES, MODULE_NAMES } from "@logistics/contracts";
import { bootstrap, discoverModules } from "@logistics/module-platform";

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "postgres://unused",
  jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
  corsOrigins: [],
  defaultTenantId: "00000000-0000-0000-0000-000000000001",
  defaultTenantSlug: "demo",
  publicTrackingEnabled: false,
};

const noopDb = {
  query: async () => ({ rows: [], rowCount: 0 }),
  connect: async () => {
    throw new Error("database connection is not expected during module wiring");
  },
} as unknown as Db;

const REQUIRED_PORT_METHODS: Record<Exclude<keyof Ports, "platform">, readonly string[]> = {
  orders: ["getShipmentMetrics", "getOrderCustomer"],
  files: ["save", "get"],
  stock: ["receiveStock", "checkAvailability", "allocate", "release", "commit", "listStock"],
  outbound: [
    "createShipment",
    "getShipment",
    "listLines",
    "setShipmentLines",
    "confirmPick",
    "confirmPack",
    "markDispatched",
    "markDelivered",
    "list",
  ],
  transport: [
    "createWaybill",
    "updateStatus",
    "getByWaybillNo",
    "getByWaybillNoAnyTenant",
  ],
  billing: ["createCharge"],
  mdm: [
    "getCustomer",
    "getWarehouse",
    "getItem",
    "getItemBySku",
    "getDefaultCarrier",
    "getCarrier",
    "getActiveCarrierContract",
    "quoteCarrierRates",
    "itemNames",
    "customerNames",
    "warehouseNames",
  ],
  tracking: ["appendEvent", "listEvents"],
  reference: ["next"],
  audit: ["record"],
};

describe("module and port contracts", () => {
  it("discovers every declared module with a migrations directory and unique name", async () => {
    const modules = await discoverModules();
    const names = modules.map((module) => module.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...MODULE_NAMES].sort());
    for (const module of modules) {
      expect(existsSync(module.migrationsDir)).toBe(true);
      expect(statSync(module.migrationsDir).isDirectory()).toBe(true);
      expect(typeof module.registerRoutes).toBe("function");
    }
  });

  it("wires every required port with the contract method surface", async () => {
    const { modules, ctx } = await bootstrap(noopDb, config);
    const names = modules.map((module) => module.name);
    expect([...names].sort()).toEqual([...MODULE_NAMES].sort());
    for (const [portName, methods] of Object.entries(REQUIRED_PORT_METHODS)) {
      const provider = ctx.ports[portName as keyof Ports] as unknown as Record<string, unknown>;
      expect(provider, `missing port ${portName}`).toBeTruthy();
      for (const method of methods) {
        expect(typeof provider[method], `${portName}.${method} must be a function`).toBe("function");
      }
    }
  });

  it("registers event handlers only for declared domain events", async () => {
    const { modules, ctx } = await bootstrap(noopDb, config);
    const declared = new Set<string>(EVENT_NAMES);
    let handlerCount = 0;
    for (const module of modules) {
      const handlers = module.createEventHandlers?.(ctx) ?? {};
      for (const [name, handler] of Object.entries(handlers)) {
        expect(declared.has(name), `${module.name} listens to unknown event ${name}`).toBe(true);
        expect(typeof handler, `${module.name}.${name} handler`).toBe("function");
        handlerCount += 1;
      }
    }
    expect(handlerCount).toBeGreaterThan(0);
  });
});
