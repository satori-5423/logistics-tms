#!/usr/bin/env node
/* Backup/restore drill: dump the source database, restore into a temporary
 * database, compare key table row counts, then drop the temporary database. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const sourceUrl =
  process.env.DATABASE_URL ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const KEY_TABLES = [
  "public._migrations",
  "platform.tenant",
  "platform.app_user",
  "mdm.customer",
  "mdm.item",
  "orders.sales_order",
  "orders.sales_order_line",
  "inbound.stock",
  "inbound.allocation",
  "outbound.shipment",
  "transport.waybill",
  "tracking.event",
  "billing.charge",
];

function tempDatabaseUrl(baseUrl, databaseName) {
  const url = new URL(baseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function run(command, args, label) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`${label} failed (${result.status}): ${detail}`);
  }
}

async function tableCounts(client, tables) {
  const counts = {};
  for (const table of tables) {
    const { rows } = await client.query(`select count(*)::bigint as count from ${table}`);
    counts[table] = Number(rows[0]?.count ?? 0);
  }
  return counts;
}

const tempDatabase = `backup_drill_${Date.now()}_${randomBytes(4).toString("hex")}`;
const tempUrl = tempDatabaseUrl(sourceUrl, tempDatabase);
const workDir = mkdtempSync(join(tmpdir(), "logistics-backup-drill-"));
const dumpFile = join(workDir, "backup.sql");

let source;
let restored;
let created = false;

try {
  const started = Date.now();
  source = new pg.Client({ connectionString: sourceUrl });
  await source.connect();

  const before = await tableCounts(source, KEY_TABLES);
  const migrationCount = await source.query("select count(*)::int as count from public._migrations");
  if (Number(migrationCount.rows[0]?.count ?? 0) === 0) {
    throw new Error("source database has no applied migrations");
  }

  await source.query(`create database "${tempDatabase}"`);
  created = true;

  run("pg_dump", ["--no-owner", "--no-privileges", "--format=plain", "--file", dumpFile, sourceUrl], "pg_dump");
  const dumpBytes = statSync(dumpFile).size;
  run(
    "psql",
    ["--dbname", tempUrl, "--set", "ON_ERROR_STOP=1", "--quiet", "--file", dumpFile],
    "psql restore",
  );

  restored = new pg.Client({ connectionString: tempUrl });
  await restored.connect();
  const after = await tableCounts(restored, KEY_TABLES);
  await restored.end();
  restored = undefined;

  const mismatches = KEY_TABLES.filter((table) => before[table] !== after[table]).map((table) => ({
    table,
    source: before[table],
    restored: after[table],
  }));
  const durationMs = Date.now() - started;

  console.log(
    JSON.stringify(
      {
        status: mismatches.length === 0 ? "ok" : "mismatch",
        database: tempDatabase,
        dumpBytes,
        durationMs,
        tablesChecked: KEY_TABLES.length,
        rows: before,
        mismatches,
      },
      null,
      2,
    ),
  );

  if (mismatches.length > 0) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`backup drill failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (restored) await restored.end().catch(() => undefined);
  if (created && source) {
    await source.query(`drop database if exists "${tempDatabase}" with (force)`).catch((error) => {
      console.error(`failed to drop temporary database ${tempDatabase}: ${error.message}`);
      process.exitCode = 1;
    });
  }
  if (source) await source.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
}
