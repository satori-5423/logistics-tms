/**
 * Replays processed domain events from the outbox into the reporting read
 * model. Reporting only consumes events and ports, so a replay is safe and
 * idempotent; it never reads another module's tables directly.
 *
 * Usage: nix develop -c npm run db:backfill:reporting
 */
import pg from "pg";
import type { AnyDomainEvent, EventName } from "@logistics/contracts";
import { bootstrap, loadConfigFromEnv } from "@logistics/module-platform";

interface OutboxRow {
  id: string;
  name: string;
  version: number;
  tenant_id: string;
  payload: unknown;
  occurred_at: Date;
}

const connectionString =
  process.env["DATABASE_URL"] ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";
const pool = new pg.Pool({ connectionString, max: 2 });

try {
  const { modules, ctx } = await bootstrap(pool, loadConfigFromEnv());
  const reporting = modules.find((module) => module.name === "reporting");
  if (!reporting?.createEventHandlers) {
    throw new Error("reporting module does not expose event handlers");
  }
  const handlers = reporting.createEventHandlers(ctx);

  const { rows } = await pool.query<OutboxRow>(
    `select id, name, version, tenant_id, payload, occurred_at
       from platform.outbox
      order by occurred_at, id`,
  );

  let applied = 0;
  let skipped = 0;
  for (const row of rows) {
    const handler = handlers[row.name];
    if (!handler) {
      skipped += 1;
      continue;
    }
    const event: AnyDomainEvent = {
      id: row.id,
      name: row.name as EventName,
      version: row.version,
      tenantId: row.tenant_id,
      occurredAt: row.occurred_at.toISOString(),
      payload: row.payload,
    } as AnyDomainEvent;
    await handler(event, ctx);
    applied += 1;
  }
  console.log(`reporting backfill: ${applied} applied, ${skipped} ignored, ${rows.length} events read`);
} finally {
  await pool.end();
}
