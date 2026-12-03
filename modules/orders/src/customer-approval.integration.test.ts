import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Customer, Item, Principal, Warehouse } from "@logistics/contracts";
import {
  createOrdersTestApp,
  createTestContext,
  createTestPool,
  deleteTenantData,
  prepareOrdersDatabase,
  type OrdersTestApp,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

const now = "2026-12-09T00:00:00.000Z";

describe.skipIf(!databaseReady)("customer order drafts and approval", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const warehouseA = randomUUID();
  const warehouseB = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();

  const customers = new Map<string, Customer>([
    [
      customerA,
      { id: customerA, code: "CUS-A", name: "Aurora Retail", contactName: null, contactPhone: null, email: null, city: "Shanghai", createdAt: now },
    ],
    [
      customerB,
      { id: customerB, code: "CUS-B", name: "Blue Harbor", contactName: null, contactPhone: null, email: null, city: "Ningbo", createdAt: now },
    ],
  ]);
  const warehouses = new Map<string, Warehouse>([
    [warehouseA, { id: warehouseA, code: "WH-A", name: "Shanghai DC", city: "Shanghai", address: null, active: true, createdAt: now }],
    [warehouseB, { id: warehouseB, code: "WH-B", name: "Ningbo DC", city: "Ningbo", address: null, active: true, createdAt: now }],
  ]);
  const items = new Map<string, Item>([
    [itemA, { id: itemA, sku: "SKU-A", name: "Widget", unit: "PCS", weightKg: 1, volumeM3: 0.1, batchTracked: false, expiryTracked: false }],
    [itemB, { id: itemB, sku: "SKU-B", name: "Gadget", unit: "PCS", weightKg: 2, volumeM3: 0.2, batchTracked: false, expiryTracked: false }],
  ]);

  const customerAPrincipal: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer-a",
    roles: ["customer"],
    permissions: [],
    customerId: customerA,
  };
  const customerBPrincipal: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer-b",
    roles: ["customer"],
    permissions: [],
    customerId: customerB,
  };
  const staffA: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff-a",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const staffB: Principal = {
    userId: randomUUID(),
    tenantId: tenantB,
    username: "staff-b",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  let app: OrdersTestApp | undefined;
  let sequence = 0;
  let events: Array<{ name: string; payload: unknown }> = [];

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await deleteTenantData(pool, [tenantA, tenantB]);
    sequence = 0;
    events = [];
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  async function buildApp(as: Principal): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      events: { publish: async (_db, event) => { events.push(event); } },
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          getCustomer: async (_tenantId: string, id: string) => customers.get(id) ?? null,
          getCustomerCredit: async () => ({ limit: 100, currency: "CNY" }),
          getWarehouse: async (_tenantId: string, id: string) => warehouses.get(id) ?? null,
          getItem: async (_tenantId: string, id: string) => items.get(id) ?? null,
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, customers.get(id)?.name ?? id])),
          warehouseNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, warehouses.get(id)?.name ?? id])),
        },
        billing: {
          customerOutstanding: async () => [{ currency: "CNY", amount: 200 }],
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
        stock: {
          checkAvailability: async () => ({ ok: true, shortages: [] }),
          allocate: async () => undefined,
          release: async () => undefined,
          commit: async () => undefined,
        },
        audit: { record: async () => undefined },
      },
    });
    app = await createOrdersTestApp(ctx, as);
    return app;
  }

  function draftBody(overrides: Record<string, unknown> = {}) {
    return {
      warehouseId: warehouseA,
      requestedDate: "2026-12-20",
      remark: "initial note",
      lines: [{ itemId: itemA, quantity: 2 }],
      ...overrides,
    };
  }

  async function createDraft(server: OrdersTestApp, overrides: Record<string, unknown> = {}): Promise<{
    id: string;
    status: string;
    customerId: string;
  }> {
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/customer/orders/drafts",
      payload: draftBody(overrides),
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; status: string; customerId: string };
  }

  it("creates and edits a draft without checking stock or publishing events", async () => {
    const server = await buildApp(customerAPrincipal);
    const draft = await createDraft(server);
    expect(draft).toMatchObject({ status: "DRAFT", customerId: customerA });
    expect(events).toHaveLength(0);

    const updated = await server.inject({
      method: "PATCH",
      url: `/api/v1/customer/orders/${draft.id}/draft`,
      payload: {
        warehouseId: warehouseB,
        requestedDate: "2026-12-25",
        remark: "updated note",
        lines: [{ itemId: itemB, quantity: 5 }],
      },
    });
    expect(updated.statusCode).toBe(200);
    const body = updated.json() as {
      status: string;
      warehouseId: string;
      requestedDate: string;
      remark: string;
      lines: Array<{ itemId: string; quantity: number }>;
    };
    expect(body).toMatchObject({ status: "DRAFT", warehouseId: warehouseB, requestedDate: "2026-12-25", remark: "updated note" });
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0]).toMatchObject({ itemId: itemB, quantity: 5 });
    expect(events).toHaveLength(0);

    const { rows } = await pool.query<{ total: number; status: string; approval_note: string | null }>(
      `select (select count(*)::int from orders.sales_order_line where order_id = $1) as total,
              status, approval_note
         from orders.sales_order where id = $1`,
      [draft.id],
    );
    expect(rows[0]).toMatchObject({ total: 1, status: "DRAFT", approval_note: null });
  });

  it("submits a draft and lets staff approve it with an event and revision", async () => {
    const server = await buildApp(customerAPrincipal);
    const draft = await createDraft(server, {
      lines: [
        { itemId: itemA, quantity: 2 },
        { itemId: itemB, quantity: 3 },
      ],
    });

    const submitted = await server.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    expect(submitted.statusCode).toBe(200);
    expect((submitted.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);

    const repeat = await server.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    expect(repeat.statusCode).toBe(409);

    const staffServer = await buildApp(staffA);
    const approved = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/approve` });
    expect(approved.statusCode).toBe(200);
    expect((approved.json() as { status: string }).status).toBe("CREATED");
    expect(events).toEqual([
      {
        name: "order.created",
        tenantId: tenantA,
        payload: expect.objectContaining({ orderId: draft.id, lineCount: 2 }),
      },
    ]);

    const revisions = await staffServer.inject({ method: "GET", url: `/api/v1/orders/${draft.id}/revisions` });
    expect(revisions.statusCode).toBe(200);
    const items = (revisions.json() as { items: Array<{ revision: number; actorUserId: string; snapshot: { status: string } }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ revision: 1, actorUserId: staffA.userId, snapshot: { status: "CREATED" } });

    const approveAgain = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/approve` });
    expect(approveAgain.statusCode).toBe(409);
  });

  it("rejects a pending order back to draft with an approval note", async () => {
    const server = await buildApp(customerAPrincipal);
    const draft = await createDraft(server);
    await server.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    expect(events).toHaveLength(0);

    const staffServer = await buildApp(staffA);
    const rejected = await staffServer.inject({
      method: "POST",
      url: `/api/v1/orders/${draft.id}/reject`,
      payload: { reason: "Please split this order" },
    });
    expect(rejected.statusCode).toBe(200);
    expect((rejected.json() as { status: string }).status).toBe("DRAFT");

    const { rows } = await pool.query<{ approval_note: string | null; status: string }>(
      `select approval_note, status from orders.sales_order where id = $1`,
      [draft.id],
    );
    expect(rows[0]).toMatchObject({ approval_note: "Please split this order", status: "DRAFT" });
    expect(events).toHaveLength(0);

    const rejectAgain = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/reject` });
    expect(rejectAgain.statusCode).toBe(409);
  });

  it("prevents another customer from editing or submitting a draft", async () => {
    const serverA = await buildApp(customerAPrincipal);
    const draft = await createDraft(serverA);
    const serverB = await buildApp(customerBPrincipal);

    const edit = await serverB.inject({
      method: "PATCH",
      url: `/api/v1/customer/orders/${draft.id}/draft`,
      payload: { remark: "not allowed" },
    });
    expect(edit.statusCode).toBe(404);

    const submit = await serverB.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    expect(submit.statusCode).toBe(404);
  });

  it("blocks allocating draft and pending orders", async () => {
    const server = await buildApp(customerAPrincipal);
    const draft = await createDraft(server);
    const staffServer = await buildApp(staffA);

    const draftAllocate = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/allocate` });
    expect(draftAllocate.statusCode).toBe(409);

    await server.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    const pendingAllocate = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/allocate` });
    expect(pendingAllocate.statusCode).toBe(409);
  });

  it("rejects invalid state transitions and cross-tenant approval", async () => {
    const server = await buildApp(customerAPrincipal);
    const draft = await createDraft(server);

    const approveDraft = await server.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/approve` });
    expect(approveDraft.statusCode).toBe(403);

    const staffServer = await buildApp(staffA);
    const rejectDraft = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/reject` });
    expect(rejectDraft.statusCode).toBe(409);

    await server.inject({ method: "POST", url: `/api/v1/customer/orders/${draft.id}/submit` });
    const otherTenantStaff = await buildApp(staffB);
    const approve = await otherTenantStaff.inject({ method: "POST", url: `/api/v1/orders/${draft.id}/approve` });
    expect(approve.statusCode).toBe(404);
  });
});
