-- Optional tenant caps. Missing rows or null values mean unlimited.
create table if not exists platform.tenant_quota (
  tenant_id uuid primary key references platform.tenant(id) on delete cascade,
  max_storage_bytes bigint,
  max_requests_per_minute integer,
  updated_at timestamptz not null default now(),
  check (max_storage_bytes is null or max_storage_bytes >= 0),
  check (max_requests_per_minute is null or max_requests_per_minute >= 1)
);
