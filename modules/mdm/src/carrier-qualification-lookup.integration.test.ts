import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MdmPort } from "@logistics/contracts";
import { mdmModule } from "./module.ts";
import { MdmRepository } from "./repository.ts";
import { createMdmTestEnv, databaseUrl, insertMdmRow } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId } = env;
const repository = new MdmRepository(pool);

describe.skipIf(!env.databaseReady)("MdmRepository.hasActiveCarrierQualification", () => {
  const carrierId = randomUUID();
  const todayCarrierId = randomUUID();
  const futureCarrierId = randomUUID();
  const otherCarrierId = randomUUID();

  beforeAll(async () => {
    const seedCarrier = (id: string, tenant: string, code: string) =>
      insertMdmRow(pool, "carrier", {
        id,
        tenant_id: tenant,
        code,
        name: `Carrier ${code}`,
      });
    const seedQualification = (
      id: string,
      tenant: string,
      carrier: string,
      type: string,
      referenceNo: string,
      validFrom: string,
      validTo: string,
      archivedAt: Date | null = null,
    ) =>
      insertMdmRow(pool, "carrier_qualification", {
        id,
        tenant_id: tenant,
        carrier_id: carrier,
        type,
        reference_no: referenceNo,
        valid_from: validFrom,
        valid_to: validTo,
        archived_at: archivedAt,
      });

    await seedCarrier(carrierId, tenantId, "CQ-MAIN");
    await seedCarrier(todayCarrierId, tenantId, "CQ-TODAY");
    await seedCarrier(futureCarrierId, tenantId, "CQ-FUTURE");
    await seedCarrier(otherCarrierId, otherTenantId, "CQ-OTHER");

    await seedQualification(
      randomUUID(),
      tenantId,
      carrierId,
      "HAZMAT",
      "HAZ-ACTIVE",
      "2026-06-10",
      "2026-06-20",
    );
    await seedQualification(
      randomUUID(),
      tenantId,
      carrierId,
      "HAZMAT",
      "HAZ-ARCHIVED",
      "2026-01-01",
      "2026-01-31",
      new Date(),
    );
    await seedQualification(
      randomUUID(),
      tenantId,
      todayCarrierId,
      "HAZMAT",
      "HAZ-TODAY",
      "1970-01-01",
      "2999-12-31",
    );
    await seedQualification(
      randomUUID(),
      tenantId,
      futureCarrierId,
      "HAZMAT",
      "HAZ-FUTURE",
      "2998-01-01",
      "2999-12-31",
    );
    await seedQualification(
      randomUUID(),
      otherTenantId,
      otherCarrierId,
      "HAZMAT",
      "HAZ-OTHER",
      "1970-01-01",
      "2999-12-31",
    );
  });

  afterAll(async () => {
    await env.cleanup();
    await env.dispose();
  });

  it("accepts inclusive valid_from and valid_to boundaries for valid HAZMAT", async () => {
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-06-09"),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-06-10"),
    ).toBe(true);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-06-15"),
    ).toBe(true);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-06-20"),
    ).toBe(true);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-06-21"),
    ).toBe(false);
  });

  it("excludes archived qualifications and other types or tenants", async () => {
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "HAZMAT", "2026-01-15"),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, carrierId, "LICENSE", "2026-06-15"),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(
        tenantId,
        carrierId,
        "CERTIFICATE",
        "2026-06-15",
      ),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(
        tenantId,
        otherCarrierId,
        "HAZMAT",
        "2026-06-15",
      ),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(
        otherTenantId,
        carrierId,
        "HAZMAT",
        "2026-06-15",
      ),
    ).toBe(false);
    expect(
      await repository.hasActiveCarrierQualification(
        otherTenantId,
        otherCarrierId,
        "HAZMAT",
        "2026-06-15",
      ),
    ).toBe(true);
  });

  it("defaults to the current UTC calendar day", async () => {
    expect(
      await repository.hasActiveCarrierQualification(tenantId, todayCarrierId, "HAZMAT"),
    ).toBe(true);
    expect(
      await repository.hasActiveCarrierQualification(tenantId, futureCarrierId, "HAZMAT"),
    ).toBe(false);
  });

  it("is exposed through MdmPort", async () => {
    const base = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: false,
      },
    };
    const port = mdmModule.createPorts?.(base, {})?.mdm as MdmPort | undefined;
    expect(port?.hasActiveCarrierQualification).toBeTypeOf("function");
    expect(
      await port!.hasActiveCarrierQualification!(tenantId, carrierId, "HAZMAT", "2026-06-15"),
    ).toBe(true);
    expect(
      await port!.hasActiveCarrierQualification!(tenantId, carrierId, "HAZMAT", "2026-06-21"),
    ).toBe(false);
    expect(
      await port!.hasActiveCarrierQualification!(tenantId, carrierId, "LICENSE", "2026-06-15"),
    ).toBe(false);
  });
});
