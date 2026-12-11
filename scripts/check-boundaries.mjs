#!/usr/bin/env node
/**
 * Enforces module ownership from docs/ownership.json.
 *
 * Usage:
 *   node scripts/check-boundaries.mjs                     # check working tree / PR range
 *   node scripts/check-boundaries.mjs --actor=<login>     # also enforce who may touch what
 *
 * Changed files come from $CHANGED_FILES (newline separated) when set, which is
 * what CI passes. Otherwise the script derives them from git.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ownership = JSON.parse(readFileSync(new URL("../docs/ownership.json", import.meta.url), "utf8"));

const actorArg = process.argv.find((arg) => arg.startsWith("--actor="));
const actor = actorArg
  ? actorArg.slice("--actor=".length)
  : (process.env.BOUNDARY_ACTOR ?? gitActor());

function gitActor() {
  try {
    return execSync("git config user.name", { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function changedFiles() {
  const fromEnv = process.env.CHANGED_FILES;
  if (fromEnv && fromEnv.trim()) {
    return fromEnv
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const collect = (command) => {
    try {
      return execSync(command, { cwd: root, encoding: "utf8" }).split("\n").map((line) => line.trim()).filter(Boolean);
    } catch {
      return [];
    }
  };
  let committed = [];
  try {
    const base = execSync("git merge-base origin/main HEAD", { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    committed = collect(`git diff --name-only ${base}..HEAD`);
  } catch {
    committed = [];
  }
  return [
    ...committed,
    ...collect("git diff --name-only --cached"),
    ...collect("git diff --name-only"),
    ...collect("git ls-files --others --exclude-standard"),
  ];
}

const shared = ownership.shared ?? [];
const owners = ownership.owners ?? [];
const architect = ownership.architect ?? "logistics-architect";

function isShared(path) {
  return shared.some((prefix) => (prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix));
}

function isLocaleCatalog(path) {
  return (
    /(^|\/)i18n\/(?:en|zh-CN|ja)\.json$/.test(path) ||
    /^packages\/i18n\/src\/locales\/(?:en|zh-CN|ja)\.json$/.test(path)
  );
}

function isGeneratedRouteInventory(path) {
  return path === "docs/route-inventory.md";
}

function ownerOf(path) {
  let best = null;
  for (const entry of owners) {
    if (path.startsWith(entry.path) && (!best || entry.path.length > best.path.length)) best = entry;
  }
  return best ? best.owner : null;
}

function allowedPrefixes(user) {
  return owners.filter((entry) => entry.owner === user).map((entry) => entry.path);
}

const files = [...new Set(changedFiles())].sort();
const errors = [];
const touched = new Set();

for (const path of files) {
  if (actor === "logistics-agent-i18n" && isLocaleCatalog(path)) {
    continue;
  }
  if (isGeneratedRouteInventory(path)) {
    continue;
  }
  if (isShared(path)) {
    if (actor && actor !== architect) {
      errors.push(`${path}: shared path, only ${architect} may change it (file an issue instead)`);
    }
    continue;
  }
  const owner = ownerOf(path);
  if (!owner) {
    errors.push(`${path}: no owner declared in docs/ownership.json`);
    continue;
  }
  touched.add(owner);
  if (actor && actor !== architect && owner !== actor) {
    errors.push(
      `${path}: owned by ${owner}, but this PR is authored by ${actor}. ` +
        `Do not change other modules; open an issue in the owning module instead.`,
    );
  }
}

if (actor && actor !== architect) {
  const allowed = allowedPrefixes(actor);
  if (allowed.length === 0 && files.length > 0) {
    errors.push(`${actor}: no module ownership registered in docs/ownership.json`);
  }
}

if (!actor && touched.size > 1) {
  errors.push(
    `changed files span ${touched.size} modules (${[...touched].join(", ")}). Split the PR or ask ${architect} to approve a cross-module change.`,
  );
}

if (errors.length > 0) {
  console.error("boundary check failed:");
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}

console.log(`boundary check passed (${files.length} changed file(s), actor=${actor || "unset"})`);
