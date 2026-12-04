-- User invitations. The raw token is returned only when the invite is created;
-- only its SHA-256 hash is persisted here.
create table if not exists platform.user_invite (
  id uuid primary key,
  tenant_id uuid not null references platform.tenant(id) on delete cascade,
  email text not null,
  roles text[] not null,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (email <> ''),
  check (cardinality(roles) >= 1),
  check (roles <@ array['staff', 'warehouse', 'finance', 'admin', 'driver']::text[])
);

create index if not exists user_invite_tenant_created_idx
  on platform.user_invite (tenant_id, created_at desc);
