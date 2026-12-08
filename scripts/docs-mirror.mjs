#!/usr/bin/env node
/**
 * Publishes the Chinese documentation mirror to
 * /var/tmp/GitHub/logistics-tms/docs-zh for the project owner.
 *
 * English docs stay in docs/**. Chinese translations live in docs/zh-CN/** so
 * they are versioned with the code. This script copies them out and writes an
 * index that lists anything still untranslated.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = process.env.DOCS_MIRROR_DIR ?? "/var/tmp/GitHub/logistics-tms/docs-zh";
const docsRoot = join(root, "docs");
const zhRoot = join(docsRoot, "zh-CN");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "zh-CN") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

const docs = [join(root, "README.md"), ...walk(docsRoot).sort()];
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const lines = ["# Logistics TMS - Chinese docs mirror", ""];
let sha = "unknown";
try {
  sha = execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
} catch {
  // repository may not have a commit yet
}
lines.push(`Source commit: \`${sha}\``, "", "| Document | Status |", "| --- | --- |");

let missing = 0;
for (const file of docs) {
  const rel = file === join(root, "README.md") ? "README.md" : relative(docsRoot, file);
  const zh = join(zhRoot, rel);
  if (existsSync(zh)) {
    const out = join(target, rel);
    mkdirSync(join(out, ".."), { recursive: true });
    cpSync(zh, out);
    lines.push(`| ${rel} | translated |`);
  } else {
    missing += 1;
    lines.push(`| ${rel} | pending translation |`);
  }
}

lines.push("", missing === 0 ? "All documents translated." : `${missing} document(s) pending translation.`);
writeFileSync(join(target, "INDEX.md"), `${lines.join("\n")}\n`);

console.log(`docs mirror written to ${target}`);
console.log(`  ${docs.length - missing}/${docs.length} translated, ${missing} pending`);
if (missing > 0) process.exitCode = 0;
