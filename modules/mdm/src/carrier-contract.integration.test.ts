import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MdmRepository } from "./repository.ts";
import { createMdmTestEnv, insertMdmRow } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId } = env;
const repository = new MdmRepository(pool);

describe.skipIf(!env.databaseReady)("MdmRepository.getActiveCarrierContract", () => {
  const carrierId = randomUUID();
  const archivedId = randomUUID();
  const earlyId = randomUUID();
  const laterId = randomUUID();

  beforeAll(async () => {
    await insertMdmRow(pool, "carrier", {
      id: carrierId,
      tenant_id: tenantId,
      code: "CT-TEST",
      name: "Contract carrier",
    });
    const insert = (id: string, validFrom: string, validTo: string, archived: boolean) =>
      insertMdmRow(pool, "carrier_contract", {
        id,
        tenant_id: tenantId,
        carrier_id: carrierId,
        contract_no: `CT-${id.slice(0, 8)}`,
        valid_from: validFrom,
        valid_to: validTo,
        archived_at: archived ? new Date() : null,
      });
    await insert(earlyId, "2026-01-01", "2026-12-31", false);
    await insert(laterId, "2026-06-01", "2026-12-31", false);
    await insert(archivedId, "2026-01-01", "2027-12-31", true);
  });

  afterAll(async () => {
    await env.cleanup();
    await env.dispose();
  });

  it("returns the latest valid contract and ignores archived or out-of-range ones", async () => {
    const active = await repository.getActiveCarrierContract(tenantId, carrierId, "2026-07-01");
    expect(active?.id).toBe(laterId);
    expect(await repository.getActiveCarrierContract(tenantId, carrierId, "2025-12-31")).toBeNull();
  });

  it("returns null for another tenant", async () => {
    expect(await repository.getActiveCarrierContract(randomUUID(), carrierId, "2026-07-01")).toBeNull();
  });
});
