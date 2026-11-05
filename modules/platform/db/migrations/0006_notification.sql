-- In-app notifications delivered to bound customer users.
create table if not exists platform.notification (
  id uuid primary key,
  tenant_id uuid not null,
  user_id uuid not null references platform.app_user(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notification_user_idx
  on platform.notification (tenant_id, user_id, created_at desc);

-- Event handlers may be retried; the same shipment notification must not be
-- inserted twice for the same user.
create unique index if not exists notification_dedupe_idx
  on platform.notification (tenant_id, user_id, type, body);
