import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { AnyDomainEvent, DomainEventInput } from "./events.ts";
import type { Ports } from "./ports.ts";

/** Any Postgres handle: the shared pool or an open transaction client. */
export type Db = Pool | PoolClient;

export interface Clock {
  now(): Date;
}

export interface AppConfig {
  nodeEnv: string;
  apiPort: number;
  databaseUrl: string;
  jwtSecret: string;
  defaultTenantId: string;
  defaultTenantSlug: string;
  corsOrigins: string[];
  publicTrackingEnabled: boolean;
  /** Durable directory for uploaded files; defaults to var/uploads. */
  uploadDir?: string;
  /** Maximum upload size in bytes; defaults to 10 MiB. */
  maxUploadBytes?: number;
}

export interface EventBus {
  publish(db: Db, event: DomainEventInput): Promise<void>;
}

export interface ModuleBase {
  db: Db;
  events: EventBus;
  clock: Clock;
  config: AppConfig;
}

export interface ModuleContext extends ModuleBase {
  ports: Ports;
}

export type EventHandler = (event: AnyDomainEvent, ctx: ModuleContext) => Promise<void>;

export const MODULE_NAMES = [
  "platform",
  "mdm",
  "orders",
  "inbound",
  "outbound",
  "transport",
  "tracking",
  "billing",
  "reporting",
] as const;
export type ModuleName = (typeof MODULE_NAMES)[number];

/**
 * Every business module exports one AppModule. The composition root discovers
 * modules under modules/ and wires them without any shared registry file.
 *
 * Optional hooks:
 * - createPorts: contribute implementations to the shared port surface
 * - createEventHandlers: react to domain events published by other modules
 */
export interface AppModule {
  readonly name: ModuleName;
  readonly migrationsDir: string;
  createPorts?(base: ModuleBase, ports: Partial<Ports>): Partial<Ports>;
  registerRoutes(app: FastifyInstance, ctx: ModuleContext): Promise<void> | void;
  createEventHandlers?(ctx: ModuleContext): Record<string, EventHandler>;
}
