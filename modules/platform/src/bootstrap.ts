import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AppConfig, AppModule, Clock, ModuleContext, ModuleName, Ports } from "@logistics/contracts";
import { MODULE_NAMES } from "@logistics/contracts";
import type { Db } from "@logistics/contracts";
import { OutboxEventBus } from "./outbox.ts";

const MODULES_ROOT = fileURLToPath(new URL("../../../modules/", import.meta.url));

const REQUIRED_PORTS = [
  "orders",
  "files",
  "stock",
  "outbound",
  "transport",
  "billing",
  "mdm",
  "tracking",
  "reference",
  "audit",
] as const;

const clock: Clock = { now: () => new Date() };

/**
 * Discovers every directory under modules/ that exports an AppModule. There is
 * no shared registry file, so adding a module never touches another module's
 * paths.
 */
export async function discoverModules(): Promise<AppModule[]> {
  const present = new Set(
    readdirSync(MODULES_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  const modules: AppModule[] = [];
  for (const name of MODULE_NAMES) {
    if (!present.has(name)) continue;
    const url = new URL(`${name}/src/module.ts`, `file://${MODULES_ROOT}`);
    const loaded = (await import(url.href)) as { default?: AppModule } & Record<string, unknown>;
    const module = (loaded.default ?? loaded[`${name}Module`]) as AppModule | undefined;
    if (!module) throw new Error(`module ${name} does not export an AppModule`);
    if (module.name !== name) throw new Error(`module ${name} reports name ${module.name}`);
    modules.push(module);
  }
  return modules;
}

export interface Bootstrapped {
  modules: AppModule[];
  ctx: ModuleContext;
}

export async function bootstrap(db: Db, config: AppConfig): Promise<Bootstrapped> {
  const modules = await discoverModules();
  const base = { db, events: new OutboxEventBus(), clock, config };
  const ports: Partial<Ports> = {};
  for (const module of modules) {
    const contributed = module.createPorts?.(base, ports);
    if (contributed) Object.assign(ports, contributed);
  }
  const missing = REQUIRED_PORTS.filter((key) => !ports[key]);
  if (missing.length > 0) {
    throw new Error(`missing ports after module wiring: ${missing.join(", ")}`);
  }
  const ctx: ModuleContext = { ...base, ports: ports as Ports };
  return { modules, ctx };
}

export function moduleNameOf(value: string): ModuleName | undefined {
  return (MODULE_NAMES as readonly string[]).includes(value) ? (value as ModuleName) : undefined;
}
