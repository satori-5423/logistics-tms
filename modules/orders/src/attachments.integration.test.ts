import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { FileObject, Principal } from "@logistics/contracts";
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

describe.skipIf(!databaseReady)("order attachments", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();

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
  let audits: Array<Record<string, unknown>> = [];
  const files = new Map<string, { tenantId: string; meta: FileObject }>();

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await deleteTenantData(pool, [tenantA, tenantB]);
    audits = [];
    files.clear();
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  function addFile(tenantId: string): string {
    const id = randomUUID();
    files.set(id, {
      tenantId,
      meta: {
        id,
        filename: "contract.pdf",
        contentType: "application/pdf",
        sizeBytes: 3,
        createdAt: now,
      },
    });
    return id;
  }

  async function insertOrder(tenantId: string): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [orderId, tenantId, `ORD-${orderId}`, customerId, warehouseId],
    );
    return orderId;
  }

  async function buildApp(as: Principal): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      clock: { now: () => new Date(now) },
      ports: {
        files: {
          save: async () => {
            throw new Error("save is not used in this test");
          },
          get: async (tenantId: string, fileId: string) => {
            const entry = files.get(fileId);
            if (!entry || entry.tenantId !== tenantId) return null;
            return { meta: entry.meta, data: new Uint8Array() };
          },
        },
        audit: {
          record: async (input: Record<string, unknown>) => {
            audits.push(input);
          },
        },
      },
    });
    app = await createOrdersTestApp(ctx, as);
    return app;
  }

  it("adds, lists and deletes an attachment", async () => {
    const server = await buildApp(staffA);
    const orderId = await insertOrder(tenantA);
    const fileId = addFile(tenantA);

    const created = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/attachments`,
      payload: { fileId, kind: "CONTRACT" },
    });
    expect(created.statusCode).toBe(201);
    const attachment = created.json() as { id: string; orderId: string; fileId: string; kind: string };
    expect(attachment).toMatchObject({ orderId, fileId, kind: "CONTRACT" });

    const listed = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/attachments` });
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { items: unknown[] }).items).toHaveLength(1);

    const deleted = await server.inject({
      method: "DELETE",
      url: `/api/v1/orders/${orderId}/attachments/${attachment.id}`,
    });
    expect(deleted.statusCode).toBe(200);
    const afterDelete = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/attachments` });
    expect(afterDelete.json()).toEqual({ items: [] });
    expect(audits.map((entry) => entry["action"])).toEqual([
      "order_attachment.create",
      "order_attachment.delete",
    ]);
  });

  it("defaults the attachment kind to OTHER", async () => {
    const server = await buildApp(staffA);
    const orderId = await insertOrder(tenantA);
    const fileId = addFile(tenantA);

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/attachments`,
      payload: { fileId },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ fileId, kind: "OTHER" });
  });

  it("rejects unknown orders, files and duplicate attachments", async () => {
    const server = await buildApp(staffA);
    const orderId = await insertOrder(tenantA);
    const fileId = addFile(tenantA);

    const unknownOrder = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${randomUUID()}/attachments`,
      payload: { fileId },
    });
    expect(unknownOrder.statusCode).toBe(404);

    const unknownFile = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/attachments`,
      payload: { fileId: randomUUID() },
    });
    expect(unknownFile.statusCode).toBe(404);

    const first = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/attachments`,
      payload: { fileId },
    });
    expect(first.statusCode).toBe(201);
    const duplicate = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/attachments`,
      payload: { fileId },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error).toMatchObject({ code: "CONFLICT" });

    const missingList = await server.inject({
      method: "GET",
      url: `/api/v1/orders/${randomUUID()}/attachments`,
    });
    expect(missingList.statusCode).toBe(404);
  });

  it("keeps attachments tenant scoped", async () => {
    const serverA = await buildApp(staffA);
    const orderA = await insertOrder(tenantA);
    const fileA = addFile(tenantA);
    const created = await serverA.inject({
      method: "POST",
      url: `/api/v1/orders/${orderA}/attachments`,
      payload: { fileId: fileA },
    });
    const attachmentId = (created.json() as { id: string }).id;
    await serverA.close();
    app = undefined;

    const serverB = await buildApp(staffB);
    const orderB = await insertOrder(tenantB);

    const otherTenantOrder = await serverB.inject({ method: "GET", url: `/api/v1/orders/${orderA}/attachments` });
    expect(otherTenantOrder.statusCode).toBe(404);

    const otherTenantFile = await serverB.inject({
      method: "POST",
      url: `/api/v1/orders/${orderB}/attachments`,
      payload: { fileId: fileA },
    });
    expect(otherTenantFile.statusCode).toBe(404);

    const otherTenantDelete = await serverB.inject({
      method: "DELETE",
      url: `/api/v1/orders/${orderA}/attachments/${attachmentId}`,
    });
    expect(otherTenantDelete.statusCode).toBe(404);
  });
});
