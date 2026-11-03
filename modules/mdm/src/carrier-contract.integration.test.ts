import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MdmRepository } from "./repository.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;
const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

describeWithDb("MdmRepository.getActiveCarrierContract", () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const repository = new MdmRepository(pool);
  const tenantId = randomUUID();
  const carrierId = randomUUID();
  const archivedId = randomUUID();
  const earlyId = randomUUID();
  const laterId = randomUUID();

  beforeAll(async () => {
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    await pool.query(
      `insert into mdm.carrier (id, tenant_id, code, name) values ($1, $2, 'CT-TEST', 'Contract carrier')`,
      [carrierId, tenantId],
    );
    const insert = (id: string, validFrom: string, validTo: string, archived: boolean) =>
      pool.query(
        `insert into mdm.carrier_contract
           (id, tenant_id, carrier_id, contract_no, valid_from, valid_to, archived_at)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [id, tenantId, carrierId, `CT-${id.slice(0, 8)}`, validFrom, validTo, archived ? new Date() : null],
      );
    await insert(earlyId, "2026-01-01", "2026-12-31", false);
    await insert(laterId, "2026-06-01", "2026-12-31", false);
    await insert(archivedId, "2026-01-01", "2027-12-31", true);
  });

  afterAll(async () => {
    await pool.query("delete from mdm.carrier_contract where tenant_id = $1", [tenantId]);
    await pool.query("delete from mdm.carrier where tenant_id = $1", [tenantId]);
    await pool.end();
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
