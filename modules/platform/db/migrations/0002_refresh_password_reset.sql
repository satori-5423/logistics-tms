-- Refresh tokens are opaque, hashed secrets. A refresh rotates its token and
-- keeps the same family id so a reused token can revoke the whole family.
create table if not exists platform.refresh_token (
  id uuid primary key,
  tenant_id uuid not null,
  user_id uuid not null references platform.app_user(id) on delete cascade,
  family_id uuid not null,
  token_hash text not null unique,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by uuid
);

create index if not exists refresh_token_user_idx
  on platform.refresh_token (tenant_id, user_id);

create index if not exists refresh_token_family_idx
  on platform.refresh_token (family_id);

create index if not exists refresh_token_expiry_idx
  on platform.refresh_token (expires_at)
  where revoked_at is null;

-- Password reset tokens are also hashed. Only one token per user stays active,
-- and completing a reset revokes every outstanding refresh token for the user.
create table if not exists platform.password_reset_token (
  id uuid primary key,
  tenant_id uuid not null,
  user_id uuid not null references platform.app_user(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create index if not exists password_reset_token_user_idx
  on platform.password_reset_token (tenant_id, user_id, expires_at desc);

create index if not exists password_reset_token_active_idx
  on platform.password_reset_token (expires_at)
  where used_at is null;
