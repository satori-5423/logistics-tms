import type { Pool, PoolClient } from "pg";
import type { Db } from "@logistics/contracts";

const RETRYABLE_CODES = new Set(["40001", "40P01"]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: string }).code;
  return code !== undefined && RETRYABLE_CODES.has(code);
}

/**
 * Run `fn` inside a transaction, reusing the client when already in one.
 * Pool level transactions are retried on serialization failures and deadlocks,
 * which can happen when two orders allocate the same lots concurrently.
 */
export async function withTransaction<T>(
  db: Db,
  fn: (client: Db) => Promise<T>,
  options: { retries?: number } = {},
): Promise<T> {
  if (typeof (db as Pool).connect !== "function") return fn(db);

  const retries = options.retries ?? 2;
  for (let attempt = 0; ; attempt += 1) {
    const client = await (db as Pool).connect();
    try {
      await client.query("begin");
      const result = await fn(client as PoolClient);
      await client.query("commit");
      return result;
    } catch (error) {
      try {
        await client.query("rollback");
      } catch {
        // the connection may already be broken; the release below recovers it
      }
      if (attempt < retries && retryable(error)) {
        await sleep(5 * 2 ** attempt);
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
