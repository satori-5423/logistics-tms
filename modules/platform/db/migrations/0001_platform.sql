create schema if not exists platform;

create table if not exists platform.tenant (
  id uuid primary key,
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists platform.app_user (
  id uuid primary key,
  tenant_id uuid not null references platform.tenant(id),
  username text not null,
  email text not null,
  password_hash text not null,
  display_name text,
  active boolean not null default true,
  customer_id uuid,
  customer_status text not null default 'none',
  created_at timestamptz not null default now(),
  unique (tenant_id, username),
  unique (tenant_id, email)
);

create table if not exists platform.user_role (
  user_id uuid not null references platform.app_user(id) on delete cascade,
  role text not null,
  primary key (user_id, role)
);

create table if not exists platform.outbox (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  version integer not null,
  payload jsonb not null,
  correlation_id text,
  occurred_at timestamptz not null,
  processed_at timestamptz,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text
);

create index if not exists outbox_due_idx
  on platform.outbox (next_attempt_at)
  where processed_at is null;

create table if not exists platform.audit_log (
  id uuid primary key,
  tenant_id uuid not null,
  actor_user_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  data jsonb,
  created_at timestamptz not null default now()
);

create table if not exists platform.sequence (
  tenant_id uuid not null,
  name text not null,
  value bigint not null default 0,
  primary key (tenant_id, name)
);

create table if not exists platform.file_object (
  id uuid primary key,
  tenant_id uuid not null,
  owner_entity text,
  owner_id text,
  filename text not null,
  content_type text not null,
  size_bytes bigint not null,
  storage_path text not null,
  created_at timestamptz not null default now()
);
