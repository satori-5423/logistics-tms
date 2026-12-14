#!/usr/bin/env node
// Enforces compressed frontend bundle budgets after the three web builds.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const APPS = [
  { name: "admin-web", entryBudgetKiB: 700, totalBudgetKiB: 800 },
  { name: "customer-web", entryBudgetKiB: 650, totalBudgetKiB: 750 },
  { name: "driver-web", entryBudgetKiB: 500, totalBudgetKiB: 600 },
];

function gzipKiB(path) {
  return gzipSync(readFileSync(path)).length / 1024;
}

let failed = false;
const results = [];

for (const app of APPS) {
  const assetsDir = join(process.cwd(), "apps", app.name, "dist", "assets");
  if (!existsSync(assetsDir) || !statSync(assetsDir).isDirectory()) {
    console.error(`${app.name}: dist/assets missing; run the web build first`);
    failed = true;
    continue;
  }
  const files = readdirSync(assetsDir).filter((file) => file.endsWith(".js") || file.endsWith(".css"));
  let totalKiB = 0;
  let entryKiB = 0;
  let entryFile = null;
  for (const file of files) {
    const sizeKiB = gzipKiB(join(assetsDir, file));
    totalKiB += sizeKiB;
    if (/^index-.*\.js$/.test(file)) {
      entryKiB += sizeKiB;
      entryFile = file;
    }
  }
  const entryOk = entryKiB <= app.entryBudgetKiB;
  const totalOk = totalKiB <= app.totalBudgetKiB;
  if (!entryOk || !totalOk) failed = true;
  results.push({
    app: app.name,
    entryFile,
    entryGzipKiB: Number(entryKiB.toFixed(1)),
    entryBudgetKiB: app.entryBudgetKiB,
    totalGzipKiB: Number(totalKiB.toFixed(1)),
    totalBudgetKiB: app.totalBudgetKiB,
    ok: entryOk && totalOk,
  });
}

console.log(JSON.stringify({ status: failed ? "over-budget" : "ok", results }, null, 2));
process.exit(failed ? 1 : 0);
