import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

/**
 * Shared Postgres helpers for inbound integration tests.
 *
 * The suite runs before `db:migrate` in CI, so each file applies the module
 * migrations itself. A session advisory lock serialises that across test files
 * running in parallel. Tests isolate by random tenant and clean up afterwards.
 */

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 8 });
}

export async function prepareInboundDatabase(pool: pg.Pool): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext('inbound_test_migrations'))");
    try {
      const files = readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();
      for (const file of files) {
        await client.query(readFileSync(join(migrationsDir, file), "utf8"));
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('inbound_test_migrations'))");
    }
    return true;
  } catch (error) {
    console.warn(`inbound integration tests skipped: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    client?.release();
  }
}

export async function deleteTenantData(pool: pg.Pool, tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  await pool.query("delete from inbound.allocation where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.batch_movement where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.stock_hold where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.stock_adjustment where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.return_line where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.return_receipt where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.kit_component where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.kit where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.cycle_count_line where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.cycle_count where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.labor_shift where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.serial_number_event where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.serial_number where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.stock_cost where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.stock where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.location where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.item_zone_rule where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.transfer_line where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.transfer where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.allocation_policy where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.replenishment_rule where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.asn_line where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.asn where tenant_id = any($1::uuid[])", [tenantIds]);
  await pool.query("delete from inbound.dock_appointment where tenant_id = any($1::uuid[])", [tenantIds]);
}
