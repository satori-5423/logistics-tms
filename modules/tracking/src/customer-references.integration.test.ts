import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
  createFakeTransport,
  createTestPool,
  createTrackingContext,
  deleteTrackingTenantData,
  describeWithDb,
  prepareTrackingDatabase,
} from "./test-support.ts";
import type { TrackingService } from "./tracking-service.ts";

describeWithDb("customer references", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const customerId = randomUUID();

  let pool: pg.Pool;
  let service: TrackingService;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTrackingDatabase(pool);
    const ctx = createTrackingContext({ pool, tenantId, transport: createFakeTransport(new Map()) });
    service = ctx.ports.tracking as TrackingService;
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await deleteTrackingTenantData(pool, [tenantId, otherTenantId]);
  });

  async function insertClaim(tenant: string, customer: string): Promise<void> {
    await pool.query(
      `insert into tracking.claim
         (id, tenant_id, waybill_no, customer_id, claim_type, description, status, submitted_by)
       values ($1, $2, $3, $4, 'DAMAGE', 'reference test', 'OPEN', $5)`,
      [randomUUID(), tenant, "WB-REF-1", customer, randomUUID()],
    );
  }

  it("returns true when the tenant has a claim for the customer", async () => {
    await insertClaim(tenantId, customerId);
    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(true);
    await expect(service.hasCustomerReferences(tenantId, randomUUID())).resolves.toBe(false);
  });

  it("returns false when the tenant has no claims", async () => {
    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(false);
  });

  it("scopes references to the tenant", async () => {
    await insertClaim(otherTenantId, customerId);

    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(otherTenantId, customerId)).resolves.toBe(true);

    await insertClaim(tenantId, customerId);
    await expect(service.hasCustomerReferences(tenantId, customerId)).resolves.toBe(true);
  });
});
