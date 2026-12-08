#!/usr/bin/env node
/**
 * Reports the Chinese documentation mirror that lives outside the repository.
 *
 * Policy: the repository only contains English documentation. Chinese
 * translations are kept in DOCS_MIRROR_DIR (default
 * /var/tmp/GitHub/logistics-tms/docs-zh) and this script never deletes or
 * overwrites them. It only reports which documents are translated, missing or
 * older than their English source, and refreshes the index.
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = process.env.DOCS_MIRROR_DIR ?? "/var/tmp/GitHub/logistics-tms/docs-zh";
const docsRoot = join(root, "docs");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

const docs = [join(root, "README.md"), ...walk(docsRoot).sort()];
mkdirSync(target, { recursive: true });

let sha = "unknown";
try {
  sha = execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
} catch {
  // repository may not have a commit yet
}

const lines = [
  "# Logistics TMS - Chinese docs mirror",
  "",
  `Source commit: \`${sha}\``,
  "",
  "| Document | Status |",
  "| --- | --- |",
];

let missing = 0;
let stale = 0;
for (const file of docs) {
  const rel = file === join(root, "README.md") ? "README.md" : relative(docsRoot, file);
  const translated = join(target, rel);
  if (!existsSync(translated)) {
    missing += 1;
    lines.push(`| ${rel} | pending translation |`);
    continue;
  }
  if (statSync(translated).mtimeMs < statSync(file).mtimeMs) {
    stale += 1;
    lines.push(`| ${rel} | needs update (English source is newer) |`);
  } else {
    lines.push(`| ${rel} | translated |`);
  }
}

lines.push(
  "",
  `Translated ${docs.length - missing - stale}/${docs.length}, pending ${missing}, stale ${stale}.`,
  "",
  "Translations live in this directory and are not part of the git repository.",
);
writeFileSync(join(target, "INDEX.md"), `${lines.join("\n")}\n`);

console.log(`docs mirror checked at ${target}`);
console.log(`  translated ${docs.length - missing - stale}/${docs.length}, pending ${missing}, stale ${stale}`);
