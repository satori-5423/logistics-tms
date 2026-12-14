import pg from "pg";
import type { EventHandler, EventName, ModuleContext } from "@logistics/contracts";
import {
  bootstrap,
  createFaultInjector,
  loadConfigFromEnv,
  parseFaultInjection,
  type FaultInjector,
} from "@logistics/module-platform";

const { Pool } = pg;

interface OutboxRow {
  id: string;
  tenant_id: string;
  name: EventName;
  version: number;
  payload: unknown;
  correlation_id: string | null;
  occurred_at: Date;
  attempts: number;
}

const POLL_INTERVAL_MS = 1000;
const MAX_ATTEMPTS = 10;

async function main(): Promise<void> {
  const config = loadConfigFromEnv();
  const pool = new Pool({ connectionString: config.databaseUrl, max: 5 });
  const { modules, ctx } = await bootstrap(pool, config);
  const faultInjector = createFaultInjector(parseFaultInjection(process.env["FAULT_INJECTION"]));

  const handlers = new Map<string, EventHandler[]>();
  for (const module of modules) {
    const map = module.createEventHandlers?.(ctx) ?? {};
    for (const [name, handler] of Object.entries(map)) {
      const list = handlers.get(name) ?? [];
      list.push(handler);
      handlers.set(name, list);
    }
  }
  console.log(
    `[worker] modules=${modules.length} events=${[...handlers.entries()]
      .map(([name, list]) => `${name}:${list.length}`)
      .join(",")}`,
  );

  let running = true;
  const stop = (): void => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (running) {
    const processed = await drainOnce(pool, handlers, ctx, faultInjector);
    if (!processed) await sleep(POLL_INTERVAL_MS);
  }

  await pool.end();
  console.log("[worker] stopped");
}

async function drainOnce(
  pool: pg.Pool,
  handlers: Map<string, EventHandler[]>,
  ctx: ModuleContext,
  faultInjector: FaultInjector,
): Promise<boolean> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<OutboxRow>(
      `select * from platform.outbox
        where processed_at is null and next_attempt_at <= now()
        order by occurred_at asc
        limit 20
        for update skip locked`,
    );
    if (rows.length === 0) return false;

    for (const row of rows) {
      const event = {
        id: row.id,
        name: row.name,
        version: row.version,
        tenantId: row.tenant_id,
        occurredAt: row.occurred_at.toISOString(),
        ...(row.correlation_id ? { correlationId: row.correlation_id } : {}),
        payload: row.payload as never,
      };
      try {
        const fault = faultInjector.consume("outbox.handler", row.name);
        if (fault.inject) throw new Error(fault.message);
        for (const handler of handlers.get(row.name) ?? []) {
          await handler(event, ctx);
        }
        await client.query(`update platform.outbox set processed_at = now(), last_error = null where id = $1`, [
          row.id,
        ]);
      } catch (error) {
        const attempts = row.attempts + 1;
        const backoffSeconds = Math.min(60 * 10, 2 ** attempts);
        await client.query(
          `update platform.outbox
              set attempts = $2,
                  last_error = $3,
                  next_attempt_at = now() + make_interval(secs => $4),
                  processed_at = case when $2 >= $5 then now() else processed_at end
            where id = $1`,
          [row.id, attempts, String(error).slice(0, 2000), backoffSeconds, MAX_ATTEMPTS],
        );
        console.error(`[worker] handler failed for ${row.name} (${row.id}) attempt ${attempts}`, error);
      }
    }
    return true;
  } finally {
    client.release();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
