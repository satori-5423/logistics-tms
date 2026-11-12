-- Feature flags are global (tenant_id null) with optional per-tenant overrides.
create table if not exists platform.feature_flag (
  id uuid primary key,
  tenant_id uuid,
  key text not null,
  enabled boolean not null default false,
  description text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create unique index if not exists feature_flag_global_key_idx
  on platform.feature_flag (key)
  where tenant_id is null;

create unique index if not exists feature_flag_tenant_key_idx
  on platform.feature_flag (tenant_id, key)
  where tenant_id is not null;

create index if not exists feature_flag_tenant_idx
  on platform.feature_flag (tenant_id);
