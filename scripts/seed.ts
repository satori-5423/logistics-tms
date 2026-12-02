/**
 * Development seed. The demo dataset lives in db/demo.sql so it can also be
 * applied with plain SQL; this script runs that file against DATABASE_URL.
 *
 * Run with: npm run db:seed
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

const demoFile = fileURLToPath(new URL("../db/demo.sql", import.meta.url));

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics",
  max: 4,
});

async function main(): Promise<void> {
  console.log("seed target:", (process.env.DATABASE_URL ?? "(default)").replace(/:[^:@]+@/, ":***@"));
  const info = await pool.query("select current_database() as db, current_user as usr, current_schema() as sch");
  console.log("seed connected:", info.rows[0]);
  const table = await pool.query("select to_regclass('platform.tenant') as tenant_table");
  console.log("seed schema check:", table.rows[0]);

  const sql = await readFile(demoFile, "utf8");
  await pool.query(sql);

  console.log("seed complete");
  console.log("  admin     admin / Admin#2026");
  console.log("  staff     staff / Staff#2026");
  console.log("  warehouse warehouse / Warehouse#2026");
  console.log("  finance   finance / Finance#2026");
  console.log("  customer  customer / Customer#2026");
  console.log("  driver    driver / Driver#2026");
}

main()
  .then(() => pool.end())
  .catch(async (error) => {
    console.error(error);
    await pool.end();
    process.exit(1);
  });
