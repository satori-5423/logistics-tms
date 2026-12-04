import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { registerDispatchMessageRoutes } from "./dispatch-message-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import {
  authHeader as auth,
  cleanupPlatformTenants,
  createTestApp,
  createTestConfig,
  createTestContext,
  createTestPool,
  describeWithDb,
  issueTestToken,
  preparePlatformDatabase,
} from "./test-support.ts";

const PASSWORD = "Secret#2026";

interface MessageItem {
  id: string;
  waybillNo: string;
  body: string;
  fromDriver: boolean;
  senderUserId: string;
  senderUsername: string;
  createdAt: string;
}

describeWithDb("dispatch messages", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "dispatch-messages",
  });

  const assignments = new Map<string, string>();
  const waybills = new Map<string, { waybillNo: string }>();

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let driverA1: UserRow;
  let driverA2: UserRow;
  let dispatcherA: UserRow;
  let dispatcherB: UserRow;
  let driverB: UserRow;
  let driverA1Token: string;
  let driverA2Token: string;
  let dispatcherAToken: string;
  let dispatcherBToken: string;
  let driverBToken: string;

  function waybillKey(tenantId: string, waybillNo: string): string {
    return `${tenantId}:${waybillNo}`;
  }

  function addWaybill(tenantId: string, waybillNo: string, driverUserId: string): void {
    assignments.set(waybillKey(tenantId, waybillNo), driverUserId);
    waybills.set(waybillKey(tenantId, waybillNo), { waybillNo });
  }

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "messages-a"],
      [tenantB, "messages-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Messages ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    driverA1 = await createUser(tenantA, "driver-a1", ["driver"]);
    driverA2 = await createUser(tenantA, "driver-a2", ["driver"]);
    dispatcherA = await createUser(tenantA, "dispatcher-a", ["staff"]);
    dispatcherB = await createUser(tenantB, "dispatcher-b", ["staff"]);
    driverB = await createUser(tenantB, "driver-b", ["driver"]);
    driverA1Token = await issueTestToken(service, driverA1);
    driverA2Token = await issueTestToken(service, driverA2);
    dispatcherAToken = await issueTestToken(service, dispatcherA);
    dispatcherBToken = await issueTestToken(service, dispatcherB);
    driverBToken = await issueTestToken(service, driverB);

    const transport = {
      getDriverUserId: async (tenantId: string, waybillNo: string) =>
        assignments.get(waybillKey(tenantId, waybillNo)) ?? null,
      getByWaybillNo: async (tenantId: string, waybillNo: string) =>
        waybills.get(waybillKey(tenantId, waybillNo)) ?? null,
    };
    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config, ports: { transport } });
    registerDispatchMessageRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"driver" | "staff">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  async function listDriver(token: string, waybillNo: string) {
    return app.inject({
      method: "GET",
      url: `/api/v1/driver/waybills/${waybillNo}/messages`,
      headers: auth(token),
    });
  }

  async function postDriver(token: string, waybillNo: string, body: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/driver/waybills/${waybillNo}/messages`,
      headers: auth(token),
      payload: { body },
    });
  }

  async function listDispatch(token: string, waybillNo: string) {
    return app.inject({
      method: "GET",
      url: `/api/v1/waybills/${waybillNo}/messages`,
      headers: auth(token),
    });
  }

  async function postDispatch(token: string, waybillNo: string, body: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/messages`,
      headers: auth(token),
      payload: { body },
    });
  }

  it("exchanges messages between the assigned driver and dispatch in order", async () => {
    const waybillNo = `WB-ORDER-${randomUUID().slice(0, 8)}`;
    addWaybill(tenantA, waybillNo, driverA1.id);

    const fromDriver = await postDriver(driverA1Token, waybillNo, "  Leaving the depot  ");
    expect(fromDriver.statusCode).toBe(201);
    const driverMessage = fromDriver.json() as MessageItem;
    expect(driverMessage).toMatchObject({
      waybillNo,
      body: "Leaving the depot",
      fromDriver: true,
      senderUserId: driverA1.id,
      senderUsername: driverA1.username,
    });

    const fromDispatch = await postDispatch(dispatcherAToken, waybillNo, "Call the customer");
    expect(fromDispatch.statusCode).toBe(201);
    const dispatchMessage = fromDispatch.json() as MessageItem;
    expect(dispatchMessage).toMatchObject({
      waybillNo,
      body: "Call the customer",
      fromDriver: false,
      senderUserId: dispatcherA.id,
      senderUsername: dispatcherA.username,
    });

    await pool.query(
      `update platform.dispatch_message
          set created_at = case when id = $1 then now() - interval '1 minute' else now() end
        where id = any($2::uuid[])`,
      [driverMessage.id, [driverMessage.id, dispatchMessage.id]],
    );

    const driverRead = await listDriver(driverA1Token, waybillNo);
    expect(driverRead.statusCode).toBe(200);
    const items = (driverRead.json() as { items: MessageItem[] }).items;
    expect(items.map((item) => item.id)).toEqual([driverMessage.id, dispatchMessage.id]);
    expect(items.map((item) => item.fromDriver)).toEqual([true, false]);

    const dispatchRead = await listDispatch(dispatcherAToken, waybillNo);
    expect(dispatchRead.statusCode).toBe(200);
    expect((dispatchRead.json() as { items: MessageItem[] }).items).toEqual(items);
  });

  it("enforces driver assignment, tenant scoping and permissions with uniform 404s", async () => {
    const waybillA = `WB-A-${randomUUID().slice(0, 8)}`;
    const waybillA2 = `WB-A2-${randomUUID().slice(0, 8)}`;
    const waybillB = `WB-B-${randomUUID().slice(0, 8)}`;
    addWaybill(tenantA, waybillA, driverA1.id);
    addWaybill(tenantA, waybillA2, driverA2.id);
    addWaybill(tenantB, waybillB, driverB.id);

    expect((await listDriver(driverA1Token, waybillA2)).statusCode).toBe(404);
    expect((await postDriver(driverA1Token, waybillA2, "not mine")).statusCode).toBe(404);
    expect((await listDriver(driverA1Token, "WB-MISSING")).statusCode).toBe(404);
    expect((await postDriver(driverA1Token, "WB-MISSING", "missing")).statusCode).toBe(404);
    expect((await listDriver(driverA2Token, waybillA2)).statusCode).toBe(200);

    expect((await listDispatch(dispatcherAToken, waybillB)).statusCode).toBe(404);
    expect((await postDispatch(dispatcherAToken, waybillB, "cross tenant")).statusCode).toBe(404);
    expect((await listDispatch(dispatcherAToken, waybillA)).statusCode).toBe(200);

    const driverOnDispatch = await listDispatch(driverA1Token, waybillA);
    expect(driverOnDispatch.statusCode).toBe(403);
    const dispatcherOnDriver = await listDriver(dispatcherAToken, waybillA);
    expect(dispatcherOnDriver.statusCode).toBe(403);

    const dispatchMessage = await postDispatch(dispatcherBToken, waybillB, "Tenant B note");
    expect(dispatchMessage.statusCode).toBe(201);
    const tenantAList = await listDispatch(dispatcherAToken, waybillA);
    expect(JSON.stringify(tenantAList.json())).not.toContain("Tenant B note");
    const tenantBList = await listDriver(driverBToken, waybillB);
    expect((tenantBList.json() as { items: MessageItem[] }).items).toHaveLength(1);

    for (const request of [
      { method: "GET", url: `/api/v1/driver/waybills/${waybillA}/messages` },
      { method: "POST", url: `/api/v1/driver/waybills/${waybillA}/messages`, payload: { body: "x" } },
      { method: "GET", url: `/api/v1/waybills/${waybillA}/messages` },
      { method: "POST", url: `/api/v1/waybills/${waybillA}/messages`, payload: { body: "x" } },
    ] as const) {
      const response = await app.inject(request);
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(401);
    }
  });

  it("rejects missing transport assignment capability with 404", async () => {
    const waybillNo = `WB-NO-CAP-${randomUUID().slice(0, 8)}`;
    addWaybill(tenantA, waybillNo, driverA1.id);
    const noCapabilityApp = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: {
        transport: {
          getByWaybillNo: async () => ({ waybillNo }),
        },
      },
    });
    registerDispatchMessageRoutes(noCapabilityApp, ctx);
    await noCapabilityApp.ready();
    try {
      const response = await noCapabilityApp.inject({
        method: "GET",
        url: `/api/v1/driver/waybills/${waybillNo}/messages`,
        headers: auth(driverA1Token),
      });
      expect(response.statusCode).toBe(404);
    } finally {
      await noCapabilityApp.close();
    }
  });

  it("validates message bodies and falls back to the sender id for missing users", async () => {
    const waybillNo = `WB-BODY-${randomUUID().slice(0, 8)}`;
    addWaybill(tenantA, waybillNo, driverA1.id);

    for (const body of ["", "   ", "x".repeat(1001)]) {
      expect((await postDriver(driverA1Token, waybillNo, body)).statusCode).toBe(400);
      expect((await postDispatch(dispatcherAToken, waybillNo, body)).statusCode).toBe(400);
    }
    const maxLength = await postDispatch(dispatcherAToken, waybillNo, "x".repeat(1000));
    expect(maxLength.statusCode).toBe(201);

    const missingSenderId = randomUUID();
    await pool.query(
      `insert into platform.dispatch_message
         (id, tenant_id, waybill_no, sender_user_id, from_driver, body)
       values (gen_random_uuid(), $1, $2, $3, true, 'from deleted user')`,
      [tenantA, waybillNo, missingSenderId],
    );
    const list = await listDispatch(dispatcherAToken, waybillNo);
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: MessageItem[] }).items;
    expect(items).toHaveLength(2);
    const fallback = items.find((item) => item.body === "from deleted user")!;
    expect(fallback).toMatchObject({
      senderUserId: missingSenderId,
      senderUsername: missingSenderId,
      fromDriver: true,
    });
  });
});
