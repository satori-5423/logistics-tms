import type { Pool, PoolClient } from "pg";
import type { Db } from "@logistics/contracts";

/** Run `fn` inside a transaction, reusing the client when already in one. */
export async function withTransaction<T>(db: Db, fn: (client: Db) => Promise<T>): Promise<T> {
  if (typeof (db as Pool).connect === "function") {
    const client = await (db as Pool).connect();
    try {
      await client.query("begin");
      const result = await fn(client as PoolClient);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  return fn(db);
}
