import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { commonResources } from "@logistics/i18n";

function resolve(bundle: Record<string, unknown>, key: string): unknown {
  return key.split(".").reduce<unknown>((current, part) => {
    if (current && typeof current === "object" && part in current) {
      return (current as Record<string, unknown>)[part];
    }
    return undefined;
  }, bundle);
}

function literalKeys(source: string): string[] {
  const keys: string[] = [];
  const pattern = /\bt\(\s*["']([^"']+)["']/g;
  let match = pattern.exec(source);
  while (match) {
    keys.push(match[1]!);
    match = pattern.exec(source);
  }
  return keys;
}

describe("reporting literal i18n keys", () => {
  it("resolves every literal t() key to a locale string", () => {
    const dir = new URL("./", import.meta.url);
    const reporting = JSON.parse(readFileSync(new URL("./i18n/en.json", dir), "utf8")) as Record<
      string,
      unknown
    >;
    const bundle = { ...commonResources.en, ...reporting };
    const keys = new Set<string>();
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".tsx") || file.endsWith(".test.tsx")) continue;
      for (const key of literalKeys(readFileSync(new URL(file, dir), "utf8"))) keys.add(key);
    }
    const invalid = [...keys].filter((key) => {
      const value = resolve(bundle, key);
      return typeof value !== "string";
    });
    expect(invalid).toEqual([]);
  });
});
