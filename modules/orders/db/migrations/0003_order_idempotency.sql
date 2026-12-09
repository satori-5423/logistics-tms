create table if not exists orders.idempotency (
  tenant_id uuid not null,
  key text not null,
  order_id uuid not null,
  request_hash text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, key)
);
