import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { platformModule } from "./module.ts";
import { PlatformPortService } from "./ports.ts";
import { createApiKeyFixture, createTenantFixture, createUserFixture } from "./test-factories.ts";
import {
  cleanupPlatformTenants,
  createTestConfig,
  createTestPool,
  describeWithDb,
  preparePlatformDatabase,
} from "./test-support.ts";

describeWithDb("platform port customer references", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerUserA = randomUUID();
  const customerApiKeyA = randomUUID();
  const customerTicketA = randomUUID();
  const customerTenantB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "platform-port-a",
  });

  let pool: ReturnType<typeof createTestPool>;
  let port: PlatformPortService;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    await createTenantFixture({ db: pool, id: tenantA, slug: `port-a-${tenantA.slice(0, 8)}` });
    await createTenantFixture({ db: pool, id: tenantB, slug: `port-b-${tenantB.slice(0, 8)}` });

    await createUserFixture({
      db: pool,
      tenantId: tenantA,
      roles: ["customer"],
      customerId: customerUserA,
      customerStatus: "active",
    });
    await createApiKeyFixture({
      db: pool,
      tenantId: tenantA,
      customerId: customerApiKeyA,
    });
    await pool.query(
      `insert into platform.support_ticket
         (id, tenant_id, customer_id, subject, created_by)
       values ($1, $2, $3, 'Customer reference ticket', $4)`,
      [randomUUID(), tenantA, customerTicketA, randomUUID()],
    );
    await createUserFixture({
      db: pool,
      tenantId: tenantB,
      roles: ["customer"],
      customerId: customerTenantB,
      customerStatus: "active",
    });

    const ports = platformModule.createPorts!(
      {
        db: pool,
        config,
        events: { publish: async () => undefined },
        clock: { now: () => new Date() },
      },
      {},
    );
    port = ports.platform as PlatformPortService;
    expect(port).toBeInstanceOf(PlatformPortService);
  });

  afterAll(async () => {
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  it("returns true for each platform reference source in the tenant", async () => {
    await expect(port.hasCustomerReferences(tenantA, customerUserA)).resolves.toBe(true);
    await expect(port.hasCustomerReferences(tenantA, customerApiKeyA)).resolves.toBe(true);
    await expect(port.hasCustomerReferences(tenantA, customerTicketA)).resolves.toBe(true);
  });

  it("returns false when the customer is not referenced", async () => {
    await expect(port.hasCustomerReferences(tenantA, randomUUID())).resolves.toBe(false);
  });

  it("isolates references by tenant", async () => {
    await expect(port.hasCustomerReferences(tenantB, customerUserA)).resolves.toBe(false);
    await expect(port.hasCustomerReferences(tenantB, customerApiKeyA)).resolves.toBe(false);
    await expect(port.hasCustomerReferences(tenantB, customerTicketA)).resolves.toBe(false);
    await expect(port.hasCustomerReferences(tenantA, customerTenantB)).resolves.toBe(false);
    await expect(port.hasCustomerReferences(tenantB, customerTenantB)).resolves.toBe(true);
  });
});
