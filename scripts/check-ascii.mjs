#!/usr/bin/env node
/**
 * Rejects non-ASCII characters outside the localized assets.
 *
 * Locale catalogs, the three root READMEs and the tests that assert localized
 * output are exempt. Everything else (code, comments, docs, templates) is
 * ASCII only, so tools and diffs stay predictable.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", ".worktrees", "coverage", ".direnv"]);
const SKIP_FILES = new Set([
  "README.md",
  "README.zh-CN.md",
  "README.ja.md",
  "package-lock.json",
  "modules/billing/src/statement-csv.test.ts",
  "modules/billing/src/statement-routes.integration.test.ts",
  "packages/ui-kit/src/resources.test.ts",
]);
const SKIP_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".pdf",
  ".zip",
]);

function isLocalized(rel) {
  const parts = rel.split("/");
  return parts.includes("i18n") || parts.includes("locales");
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (stat.isFile()) {
      out.push(full);
    }
  }
  return out;
}

const problems = [];

for (const file of walk(root)) {
  const rel = relative(root, file).split("\\").join("/");
  if (SKIP_FILES.has(rel) || isLocalized(rel) || SKIP_EXTENSIONS.has(extname(rel).toLowerCase())) {
    continue;
  }
  const bytes = readFileSync(file);
  if (bytes.includes(0)) continue;
  const text = bytes.toString("utf8");
  if (!/[^\x00-\x7F]/.test(text)) continue;
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (/[^\x00-\x7F]/.test(line)) {
      problems.push(`${rel}:${index + 1}: ${line.trim().slice(0, 120)}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`Non-ASCII characters found outside localized assets (${problems.length} lines):`);
  for (const problem of problems.slice(0, 50)) {
    console.error(`  ${problem}`);
  }
  process.exit(1);
}

console.log("ASCII check passed");
