import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { billingModule } from "@logistics/module-billing";
import { inboundModule } from "@logistics/module-inbound";
import { mdmModule } from "@logistics/module-mdm";
import { ordersModule } from "@logistics/module-orders";
import { outboundModule } from "@logistics/module-outbound";
import { reportingModule } from "@logistics/module-reporting";
import { trackingModule } from "@logistics/module-tracking";
import { transportModule } from "@logistics/module-transport";
import { AuditService } from "./ports.ts";
import { registerTenantDeletionRoutes } from "./tenant-deletion-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { createTenantFixture, createUserFixture } from "./test-factories.ts";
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

interface RequestResult {
  totalRows: number;
  tables: Array<{ table: string; rows: number }>;
  deletedAt: string;
}

interface RequestBody {
  id: string;
  tenantId: string;
  status: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  result: RequestResult | null;
}

const EXTERNAL_TABLES = [
  "mdm.customer",
  "orders.sales_order",
  "inbound.stock",
  "outbound.pick_wave",
  "outbound.shipment",
  "transport.waybill",
  "tracking.event",
  "billing.charge",
  "reporting.order_fact",
] as const;

describeWithDb("tenant deletion requests", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const ids = {
    customerA: randomUUID(),
    customerB: randomUUID(),
    orderA: randomUUID(),
    orderLineA: randomUUID(),
    orderB: randomUUID(),
    orderLineB: randomUUID(),
    stockA: randomUUID(),
    stockB: randomUUID(),
    waveA: randomUUID(),
    waveB: randomUUID(),
    shipmentA: randomUUID(),
    shipmentB: randomUUID(),
    waybillA: randomUUID(),
    waybillB: randomUUID(),
    trackingA: randomUUID(),
    trackingB: randomUUID(),
    chargeA: randomUUID(),
    chargeB: randomUUID(),
    factA: randomUUID(),
    factB: randomUUID(),
    subscriptionA: randomUUID(),
    subscriptionB: randomUUID(),
    outboxA: randomUUID(),
    outboxB: randomUUID(),
    deliveryA: randomUUID(),
    deliveryB: randomUUID(),
    seedAuditA: randomUUID(),
    seedAuditB: randomUUID(),
  };
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "tenant-deletion-a",
  });

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let adminA: UserRow;
  let adminA2: UserRow;
  let staffA: UserRow;
  let adminB: UserRow;
  let adminAToken: string;
  let adminA2Token: string;
  let staffAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool, [
      mdmModule.migrationsDir,
      ordersModule.migrationsDir,
      inboundModule.migrationsDir,
      outboundModule.migrationsDir,
      transportModule.migrationsDir,
      trackingModule.migrationsDir,
      billingModule.migrationsDir,
      reportingModule.migrationsDir,
    ]);
    await createTenantFixture({ db: pool, id: tenantA, slug: `delete-a-${tenantA.slice(0, 8)}` });
    await createTenantFixture({ db: pool, id: tenantB, slug: `delete-b-${tenantB.slice(0, 8)}` });

    service = createPlatformService(pool, config);
    adminA = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["admin"] });
    adminA2 = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["admin"] });
    staffA = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["staff"] });
    adminB = await createUserFixture({ db: pool, tenantId: tenantB, roles: ["admin"] });
    adminAToken = await issueTestToken(service, adminA);
    adminA2Token = await issueTestToken(service, adminA2);
    staffAToken = await issueTestToken(service, staffA);
    adminBToken = await issueTestToken(service, adminB);

    await pool.query(
      `insert into platform.notification_preference (user_id, type, in_app, email)
       values ($1, 'shipment.delivered', false, true),
              ($2, 'shipment.delivered', true, true),
              ($3, 'shipment.delivered', true, false)`,
      [adminA.id, adminA2.id, adminB.id],
    );
    await pool.query(
      `insert into platform.retention_policy (tenant_id, entity, retain_days, updated_by)
       values ($1, 'audit_logs', 30, $2), ($3, 'audit_logs', 60, $4)`,
      [tenantA, adminA.id, tenantB, adminB.id],
    );

    for (const [tenantId, suffix, userId, subId, eventId, deliveryId, auditId] of [
      [tenantA, "a", adminA.id, ids.subscriptionA, ids.outboxA, ids.deliveryA, ids.seedAuditA],
      [tenantB, "b", adminB.id, ids.subscriptionB, ids.outboxB, ids.deliveryB, ids.seedAuditB],
    ] as const) {
      await pool.query(
        `insert into platform.webhook_subscription (id, tenant_id, url, secret, events)
         values ($1, $2, 'https://example.test/hook', 'secret-0123456789', array['order.created'])`,
        [subId, tenantId],
      );
      await pool.query(
        `insert into platform.outbox
           (id, tenant_id, name, version, payload, occurred_at, processed_at)
         values ($1, $2, 'order.created', 1, '{}'::jsonb, now(), now())`,
        [eventId, tenantId],
      );
      await pool.query(
        `insert into platform.webhook_delivery
           (id, subscription_id, event_id, event_name, payload)
         values ($1, $2, $3, 'order.created', '{}'::jsonb)`,
        [deliveryId, subId, eventId],
      );
      await pool.query(
        `insert into platform.audit_log
           (id, tenant_id, actor_user_id, action, entity, entity_id, data)
         values ($1, $2, $3, 'seed.before.delete', 'seed', $4, '{}'::jsonb)`,
        [auditId, tenantId, userId, suffix],
      );

      const customerId = suffix === "a" ? ids.customerA : ids.customerB;
      const orderId = suffix === "a" ? ids.orderA : ids.orderB;
      const lineId = suffix === "a" ? ids.orderLineA : ids.orderLineB;
      const stockId = suffix === "a" ? ids.stockA : ids.stockB;
      const waveId = suffix === "a" ? ids.waveA : ids.waveB;
      const shipmentId = suffix === "a" ? ids.shipmentA : ids.shipmentB;
      const waybillId = suffix === "a" ? ids.waybillA : ids.waybillB;
      const trackingId = suffix === "a" ? ids.trackingA : ids.trackingB;
      const chargeId = suffix === "a" ? ids.chargeA : ids.chargeB;
      const warehouseId = randomUUID();
      const itemId = randomUUID();

      await pool.query(
        `insert into mdm.customer (id, tenant_id, code, name) values ($1, $2, $3, $4)`,
        [customerId, tenantId, `CUS-${suffix}`, `Tenant ${suffix} customer`],
      );
      await pool.query(
        `insert into orders.sales_order
           (id, tenant_id, reference, customer_id, warehouse_id, status)
         values ($1, $2, $3, $4, $5, 'DRAFT')`,
        [orderId, tenantId, `SO-${suffix}`, customerId, warehouseId],
      );
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, 'Test item', 2)`,
        [lineId, orderId, itemId],
      );
      await pool.query(
        `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, qty_on_hand)
         values ($1, $2, $3, $4, 5)`,
        [stockId, tenantId, warehouseId, itemId],
      );
      await pool.query(
        `insert into outbound.shipment (id, tenant_id, order_id, warehouse_id)
         values ($1, $2, $3, $4)`,
        [shipmentId, tenantId, orderId, warehouseId],
      );
      await pool.query(
        `insert into outbound.pick_wave (id, tenant_id, warehouse_id)
         values ($1, $2, $3)`,
        [waveId, tenantId, warehouseId],
      );
      await pool.query(
        `insert into outbound.pick_wave_shipment (wave_id, shipment_id) values ($1, $2)`,
        [waveId, shipmentId],
      );
      await pool.query(
        `insert into transport.waybill
           (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
            origin_city, destination_city, selection_strategy, selection_reason)
         values ($1, $2, $3, $4, $5, $6, 'Test Carrier', 'Shanghai', 'Beijing',
                 'CALLER', 'test fixture')`,
        [waybillId, tenantId, `WB-${suffix}`, orderId, customerId, randomUUID()],
      );
      await pool.query(
        `insert into tracking.event
           (id, tenant_id, waybill_no, status, occurred_at)
         values ($1, $2, $3, 'CREATED', now())`,
        [trackingId, tenantId, `WB-${suffix}`],
      );
      await pool.query(
        `insert into billing.charge
           (id, tenant_id, order_id, description, amount, currency)
         values ($1, $2, $3, 'Freight', 1200, 'CNY')`,
        [chargeId, tenantId, orderId],
      );
      await pool.query(
        `insert into reporting.order_fact
           (tenant_id, order_id, customer_id, reference, warehouse_id, created_at)
         values ($1, $2, $3, $4, $5, now())`,
        [tenantId, orderId, customerId, `SO-${suffix}`, warehouseId],
      );
    }

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerTenantDeletionRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const name of [
      "orders.sales_order",
      "outbound.pick_wave",
      "outbound.shipment",
      "inbound.stock",
      "mdm.customer",
      "transport.waybill",
      "tracking.event",
      "billing.charge",
      "reporting.order_fact",
    ]) {
      await pool?.query(`delete from ${name} where tenant_id = any($1::uuid[])`, [
        [tenantA, tenantB],
      ]);
    }
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  it("requires platform:admin and validates request bodies", async () => {
    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(staffAToken),
    });
    expect(forbidden.statusCode).toBe(403);

    const missingReason = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: {},
    });
    expect(missingReason.statusCode).toBe(400);

    const longReason = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: { reason: "x".repeat(501) },
    });
    expect(longReason.statusCode).toBe(400);

    const badId = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-deletion-requests/not-a-uuid",
      headers: auth(adminAToken),
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates, isolates and rejects a request with a second admin", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: { reason: "contract ended" },
    });
    expect(created.statusCode).toBe(201);
    const request = created.json() as RequestBody;
    expect(request).toMatchObject({
      tenantId: tenantA,
      status: "PENDING",
      reason: "contract ended",
      requestedBy: adminA.id,
      reviewedBy: null,
      reviewedAt: null,
      result: null,
    });
    expect(Number.isFinite(new Date(request.requestedAt).getTime())).toBe(true);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: { reason: "duplicate" },
    });
    expect(duplicate.statusCode).toBe(409);

    const tenantBRequest = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminBToken),
      payload: { reason: "tenant b retention" },
    });
    expect(tenantBRequest.statusCode).toBe(201);

    const listA = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
    });
    expect(listA.statusCode).toBe(200);
    expect((listA.json() as { items: RequestBody[] }).items.map((item) => item.id)).toEqual([
      request.id,
    ]);

    const listB = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminBToken),
    });
    expect((listB.json() as { items: RequestBody[] }).items.map((item) => item.id)).toEqual([
      (tenantBRequest.json() as RequestBody).id,
    ]);

    for (const [method, suffix, payload] of [
      ["GET", "", undefined],
      ["POST", "/review", { decision: "APPROVE" }],
      ["POST", "/preview", undefined],
      ["POST", "/execute", undefined],
    ] as const) {
      const crossTenant = await app.inject({
        method,
        url: `/api/v1/platform/tenant-deletion-requests/${request.id}${suffix}`,
        headers: auth(adminBToken),
        payload,
      });
      expect(crossTenant.statusCode).toBe(404);
    }

    const invalidDecision = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminA2Token),
      payload: { decision: "MAYBE" },
    });
    expect(invalidDecision.statusCode).toBe(400);

    const selfReview = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminAToken),
      payload: { decision: "REJECT", note: "self" },
    });
    expect(selfReview.statusCode).toBe(403);
    expect((selfReview.json() as { error: { message: string } }).error.message).toBe(
      "a second platform admin must review the request",
    );

    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminA2Token),
      payload: { decision: "REJECT", note: "missing approval" },
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({
      id: request.id,
      status: "REJECTED",
      reviewedBy: adminA2.id,
      reviewNote: "missing approval",
    });
    expect((rejected.json() as RequestBody).reviewedAt).toBeTruthy();

    const rejectAgain = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminA2Token),
      payload: { decision: "APPROVE" },
    });
    expect(rejectAgain.statusCode).toBe(409);

    const rejectExecute = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/execute`,
      headers: auth(adminAToken),
    });
    expect(rejectExecute.statusCode).toBe(409);
  });

  it("previews dry-run counts and executes an approved request across all module schemas", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: { reason: "compliance erasure" },
    });
    expect(created.statusCode).toBe(201);
    const request = created.json() as RequestBody;

    const executePending = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/execute`,
      headers: auth(adminAToken),
    });
    expect(executePending.statusCode).toBe(409);

    const previewPending = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/preview`,
      headers: auth(adminAToken),
    });
    expect(previewPending.statusCode).toBe(200);
    expect(previewPending.json()).toMatchObject({
      requestId: request.id,
      tenantId: tenantA,
      status: "PENDING",
      dryRun: true,
    });
    const preview = previewPending.json() as {
      totalRows: number;
      tables: Array<{ table: string; rows: number }>;
    };
    expect(preview.totalRows).toBeGreaterThan(0);
    expect(await rowCount("mdm.customer", tenantA)).toBe(1);
    expect(await countByIds("orders.sales_order_line", [ids.orderLineA])).toBe(1);

    const selfApprove = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminAToken),
      payload: { decision: "APPROVE" },
    });
    expect(selfApprove.statusCode).toBe(403);

    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/review`,
      headers: auth(adminA2Token),
      payload: { decision: "APPROVE" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      id: request.id,
      status: "APPROVED",
      reviewedBy: adminA2.id,
    });

    const duplicateApproved = await app.inject({
      method: "POST",
      url: "/api/v1/platform/tenant-deletion-requests",
      headers: auth(adminAToken),
      payload: { reason: "still active" },
    });
    expect(duplicateApproved.statusCode).toBe(409);

    const previewApproved = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/preview`,
      headers: auth(adminAToken),
    });
    expect(previewApproved.statusCode).toBe(200);
    expect((previewApproved.json() as { totalRows: number }).totalRows).toBe(preview.totalRows);

    const executed = await app.inject({
      method: "POST",
      url: `/api/v1/platform/tenant-deletion-requests/${request.id}/execute`,
      headers: auth(adminA2Token),
    });
    expect(executed.statusCode).toBe(200);
    const completed = executed.json() as RequestBody;
    expect(completed.status).toBe("COMPLETED");
    expect(completed.result).toMatchObject({
      totalRows: preview.totalRows,
    });
    expect(Number.isFinite(new Date(completed.result!.deletedAt).getTime())).toBe(true);
    const tables = completed.result!.tables;
    expect(tables).toEqual(preview.tables);
    expect(tables.map((entry) => entry.table)).not.toContain("platform.audit_log");
    expect(tables.map((entry) => entry.table)).not.toContain(
      "platform.tenant_deletion_request",
    );
    for (const table of [
      "platform.tenant",
      "platform.app_user",
      "platform.user_role",
      "platform.notification_preference",
      "platform.webhook_delivery",
      "mdm.customer",
      "orders.sales_order",
      "orders.sales_order_line",
      "inbound.stock",
      "outbound.pick_wave",
      "outbound.shipment",
      "outbound.pick_wave_shipment",
      "transport.waybill",
      "tracking.event",
      "billing.charge",
      "reporting.order_fact",
    ]) {
      expect(tables.find((entry) => entry.table === table)?.rows).toBeGreaterThan(0);
    }
    expect(tables.find((entry) => entry.table === "platform.tenant")?.rows).toBe(1);
    expect(tables.find((entry) => entry.table === "mdm.customer")?.rows).toBe(1);
    expect(tables.find((entry) => entry.table === "orders.sales_order_line")?.rows).toBe(1);
    expect(tables.find((entry) => entry.table === "outbound.pick_wave_shipment")?.rows).toBe(1);
    expect(
      tables.reduce((sum, entry) => sum + entry.rows, 0),
    ).toBe(completed.result!.totalRows);

    // Tenant A is erased from every monitored schema.
    for (const name of EXTERNAL_TABLES) {
      expect(await rowCount(name, tenantA)).toBe(0);
    }
    expect(await rowCount("platform.tenant", tenantA, "id")).toBe(0);
    expect(await rowCount("platform.app_user", tenantA)).toBe(0);
    expect(await countByIds("orders.sales_order_line", [ids.orderLineA])).toBe(0);
    expect(
      await countByIds("outbound.pick_wave_shipment", [ids.waveA], "wave_id"),
    ).toBe(0);
    expect(await countByIds("platform.notification_preference", [adminA.id], "user_id")).toBe(0);
    expect(await countByIds("platform.user_role", [adminA.id], "user_id")).toBe(0);
    expect(await countByIds("platform.webhook_delivery", [ids.deliveryA])).toBe(0);

    // Audit log and deletion request tombstones are retained.
    const auditActions = await pool.query<{ action: string }>(
      `select action from platform.audit_log where tenant_id = $1 order by created_at, id`,
      [tenantA],
    );
    const actions = auditActions.rows.map((row) => row.action);
    expect(actions).toContain("seed.before.delete");
    expect(actions).toContain("tenant.deletion.request");
    expect(actions).toContain("tenant.deletion.approve");
    expect(actions).toContain("tenant.deletion.reject");
    expect(actions).toContain("tenant.deletion.execute");
    const requests = await pool.query<{ status: string; result: RequestResult | null }>(
      `select status, result from platform.tenant_deletion_request where tenant_id = $1`,
      [tenantA],
    );
    expect(requests.rows.map((row) => row.status).sort()).toEqual(["COMPLETED", "REJECTED"]);
    const retained = requests.rows.find((row) => row.status === "COMPLETED")!;
    expect(retained.result).toMatchObject({
      totalRows: completed.result!.totalRows,
      tables: preview.tables,
      deletedAt: completed.result!.deletedAt,
    });

    // Tenant B is completely untouched.
    expect(await rowCount("platform.tenant", tenantB, "id")).toBe(1);
    expect(await rowCount("platform.audit_log", tenantB)).toBeGreaterThanOrEqual(2);
    expect(await rowCount("platform.tenant_deletion_request", tenantB)).toBe(1);
    for (const name of EXTERNAL_TABLES) {
      expect(await rowCount(name, tenantB)).toBe(1);
    }
    expect(await countByIds("orders.sales_order_line", [ids.orderLineB])).toBe(1);
    expect(
      await countByIds("outbound.pick_wave_shipment", [ids.waveB], "wave_id"),
    ).toBe(1);
    expect(await countByIds("platform.notification_preference", [adminB.id], "user_id")).toBe(1);
    expect(await countByIds("platform.user_role", [adminB.id], "user_id")).toBe(1);
    expect(await countByIds("platform.webhook_delivery", [ids.deliveryB])).toBe(1);
  });

  async function rowCount(
    qualifiedTable: string,
    tenantId: string,
    column = "tenant_id",
  ): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      `select count(*)::int as count from ${qualifiedTable} where ${column} = $1`,
      [tenantId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  async function countByIds(
    qualifiedTable: string,
    values: string[],
    column = "id",
  ): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      `select count(*)::int as count from ${qualifiedTable} where ${column} = any($1::uuid[])`,
      [values],
    );
    return Number(rows[0]?.count ?? 0);
  }
});
