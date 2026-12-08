#!/usr/bin/env node
/* Applies every modules/<name>/db/migrations/*.sql file in lexical order. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = fileURLToPath(new URL("..", import.meta.url));
const modulesDir = join(root, "modules");
const databaseUrl =
  process.env.DATABASE_URL ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();

await client.query(`
  create table if not exists public._migrations (
    id text primary key,
    applied_at timestamptz not null default now()
  )
`);

const applied = new Set(
  (await client.query("select id from public._migrations")).rows.map((row) => row.id),
);

const modules = readdirSync(modulesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

let count = 0;
for (const moduleName of modules) {
  const dir = join(modulesDir, moduleName, "db", "migrations");
  if (!existsSync(dir)) continue;
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const id = `${moduleName}/${file}`;
    if (applied.has(id)) continue;
    const sql = readFileSync(join(dir, file), "utf8");
    process.stdout.write(`applying ${id} ... `);
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into public._migrations (id) values ($1)", [id]);
      await client.query("commit");
      process.stdout.write("ok\n");
      count += 1;
    } catch (error) {
      await client.query("rollback");
      console.error(`failed\n${error.message}`);
      process.exitCode = 1;
      await client.end();
      process.exit(1);
    }
  }
}

console.log(`\n${count} migration(s) applied`);
await client.end();
