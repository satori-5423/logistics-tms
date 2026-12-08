#!/usr/bin/env node
/**
 * Verifies that every locale file of a feature exposes exactly the same keys.
 * Feature i18n lives next to the feature so UI modules never edit one shared
 * catalog file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const LOCALES = ["en", "zh-CN", "ja"];
const SEARCH_ROOTS = ["apps", "packages"];

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry === "dist" || entry === ".worktrees") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "locales" || (entry === "i18n" && !existsSync(join(full, "package.json")))) out.push(full);
      walk(full, out);
    }
  }
  return out;
}

function flatten(value, prefix = "", out = new Map()) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else {
    out.set(prefix, value);
  }
  return out;
}

function load(file) {
  try {
    return flatten(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

let failures = 0;
let checked = 0;

for (const searchRoot of SEARCH_ROOTS) {
  for (const dir of walk(join(root, searchRoot))) {
    const files = readdirSync(dir).filter((file) => file.endsWith(".json"));
    if (files.length === 0) continue;
    checked += 1;
    const maps = new Map();
    for (const locale of LOCALES) {
      const file = join(dir, `${locale}.json`);
      const map = load(file);
      if (!map) {
        console.error(`missing or invalid locale file: ${relative(root, file)}`);
        failures += 1;
        continue;
      }
      maps.set(locale, map);
    }
    if (maps.size < LOCALES.length) continue;
    const base = maps.get("en");
    for (const locale of LOCALES.slice(1)) {
      const map = maps.get(locale);
      for (const key of base.keys()) {
        if (!map.has(key)) {
          console.error(`key "en:${key}" missing in ${relative(root, join(dir, `${locale}.json`))}`);
          failures += 1;
        }
      }
      for (const key of map.keys()) {
        if (!base.has(key)) {
          console.error(`key "${locale}:${key}" missing in ${relative(root, join(dir, "en.json"))}`);
          failures += 1;
        }
      }
    }
  }
}

if (failures > 0) {
  console.error(`i18n check failed with ${failures} problem(s)`);
  process.exit(1);
}

console.log(`i18n check passed (${checked} locale group(s), languages: ${LOCALES.join(", ")})`);
