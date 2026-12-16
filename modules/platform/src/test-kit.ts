import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import pg from "pg";
import type { Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

/** Shared test harness primitives used by module integration tests. */
export function createTestPool(connectionString: string, max = 8): pg.Pool {
  return new pg.Pool({ connectionString, max });
}

export interface TestMigrationOptions {
  directories: string[];
  lockKey: string;
  /** When set, failures warn and return false instead of throwing. */
  warnPrefix?: string;
}

/** Apply module migrations under a session advisory lock. */
export async function applyTestMigrations(
  pool: pg.Pool,
  options: TestMigrationOptions,
): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("select pg_advisory_lock(hashtext($1))", [options.lockKey]);
    try {
      for (const directory of options.directories) {
        const files = readdirSync(directory)
          .filter((name) => name.endsWith(".sql"))
          .sort();
        for (const file of files) {
          await client.query(readFileSync(join(directory, file), "utf8"));
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [options.lockKey]);
    }
    return true;
  } catch (error) {
    if (options.warnPrefix !== undefined) {
      console.warn(
        `${options.warnPrefix} integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
    throw error;
  } finally {
    client?.release();
  }
}

/** Inject the request principal from a test callback. */
export function installTestPrincipal(
  app: FastifyInstance,
  getPrincipal: (request: FastifyRequest) => Principal | null | Promise<Principal | null>,
): void {
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    request.principal = await getPrincipal(request);
  });
}

/** Map AppError and unexpected errors to the production error envelope. */
export function installTestErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((rawError, _request, reply) => {
    if (rawError instanceof AppError) {
      reply.status(rawError.status).send({
        error: { code: rawError.code, message: rawError.message, details: rawError.details },
      });
      return;
    }
    const error = rawError as Error & { statusCode?: number };
    const status = error.statusCode ?? 500;
    reply.status(status).send({
      error: {
        code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL",
        message: error instanceof Error ? error.message : "unknown error",
      },
    });
  });
}
