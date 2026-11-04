-- API keys authenticate as a stored role set and optional customer scope.
-- Only the SHA-256 hash of the secret is persisted; the prefix is non-secret
-- and lets authentication find the row before comparing the secret.
create table if not exists platform.api_key (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid,
  name text not null,
  prefix text not null unique,
  secret_hash text not null,
  roles text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists api_key_tenant_idx
  on platform.api_key (tenant_id, created_at desc);
