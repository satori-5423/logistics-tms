import { randomUUID } from "node:crypto";
import type { Db, Role } from "@logistics/contracts";
import { generateApiKey } from "./api-key.ts";
import { withTransaction } from "./tx.ts";

export interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  customerId: string | null;
  roles: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreateApiKeyInput {
  tenantId: string;
  customerId: string | null;
  name: string;
  roles: Role[];
}

export interface CreatedApiKey {
  item: ApiKeyItem;
  token: string;
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

export function mapApiKeyRow(row: Record<string, unknown>): ApiKeyItem {
  return {
    id: String(row["id"]),
    name: String(row["name"]),
    prefix: String(row["prefix"]),
    customerId: row["customer_id"] == null ? null : String(row["customer_id"]),
    roles: Array.isArray(row["roles"]) ? row["roles"].map(String) : [],
    createdAt: iso(row["created_at"]),
    lastUsedAt: row["last_used_at"] == null ? null : iso(row["last_used_at"]),
    revokedAt: row["revoked_at"] == null ? null : iso(row["revoked_at"]),
  };
}

export async function listApiKeys(
  db: Db,
  tenantId: string,
  customerId?: string,
): Promise<ApiKeyItem[]> {
  const { rows } = await db.query(
    `select id, name, prefix, customer_id, roles, created_at, last_used_at, revoked_at
       from platform.api_key
      where tenant_id = $1
        and ($2::uuid is null or customer_id = $2)
      order by created_at desc
      limit 200`,
    [tenantId, customerId ?? null],
  );
  return rows.map(mapApiKeyRow);
}

export async function createApiKey(db: Db, input: CreateApiKeyInput): Promise<CreatedApiKey> {
  const generated = generateApiKey();
  const id = randomUUID();
  const { rows } = await db.query(
    `insert into platform.api_key
       (id, tenant_id, customer_id, name, prefix, secret_hash, roles)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id, name, prefix, customer_id, roles, created_at, last_used_at, revoked_at`,
    [
      id,
      input.tenantId,
      input.customerId,
      input.name,
      generated.prefix,
      generated.secretHash,
      input.roles,
    ],
  );
  return { item: mapApiKeyRow(rows[0]!), token: generated.token };
}

export async function revokeApiKey(
  db: Db,
  tenantId: string,
  id: string,
  customerId?: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `update platform.api_key
        set revoked_at = coalesce(revoked_at, now())
      where tenant_id = $1 and id = $2
        and ($3::uuid is null or customer_id = $3)
      returning id`,
    [tenantId, id, customerId ?? null],
  );
  return Boolean(rowCount);
}

export interface RotatedApiKey {
  revoked: ApiKeyItem;
  created: CreatedApiKey;
}

/**
 * Revoke an active customer key and create its replacement in one transaction.
 * The row lock makes concurrent rotations resolve to at most one new key.
 */
export async function rotateApiKey(
  db: Db,
  tenantId: string,
  id: string,
  customerId: string,
): Promise<RotatedApiKey | null> {
  return withTransaction(db, async (client) => {
    const { rows } = await client.query(
      `select id, name, prefix, customer_id, roles, created_at, last_used_at, revoked_at
         from platform.api_key
        where tenant_id = $1 and id = $2 and customer_id = $3 and revoked_at is null
        for update`,
      [tenantId, id, customerId],
    );
    const existing = rows[0];
    if (!existing) return null;

    const { rows: revoked } = await client.query(
      `update platform.api_key
          set revoked_at = now()
        where id = $1
        returning id, name, prefix, customer_id, roles, created_at, last_used_at, revoked_at`,
      [String(existing["id"])],
    );
    const created = await createApiKey(client, {
      tenantId,
      customerId,
      name: String(existing["name"]),
      roles: ["customer"],
    });
    return { revoked: mapApiKeyRow(revoked[0]!), created };
  });
}
