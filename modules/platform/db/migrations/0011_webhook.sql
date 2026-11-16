-- Tenant webhook subscriptions and their delivery log. The secret is stored in
-- plaintext because the dispatcher must recompute the request signature.
create table if not exists platform.webhook_subscription (
  id uuid primary key,
  tenant_id uuid not null references platform.tenant(id) on delete cascade,
  url text not null,
  secret text not null,
  events text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (url ~ '^https?://'),
  check (secret <> '')
);

create index if not exists webhook_subscription_tenant_idx
  on platform.webhook_subscription (tenant_id, active);

create table if not exists platform.webhook_delivery (
  id uuid primary key,
  subscription_id uuid not null references platform.webhook_subscription(id) on delete cascade,
  event_id uuid not null references platform.outbox(id) on delete cascade,
  event_name text not null,
  payload jsonb not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (subscription_id, event_id),
  check (status in ('pending', 'delivered', 'failed')),
  check (attempts >= 0)
);

create index if not exists webhook_delivery_due_idx
  on platform.webhook_delivery (next_attempt_at)
  where status = 'pending';

create index if not exists webhook_delivery_subscription_idx
  on platform.webhook_delivery (subscription_id, created_at desc);
