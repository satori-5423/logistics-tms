create table if not exists orders.order_revision (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null references orders.sales_order(id) on delete cascade,
  revision integer not null,
  snapshot jsonb not null,
  actor_user_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, order_id, revision)
);

create index if not exists order_revision_order_idx
  on orders.order_revision (tenant_id, order_id, revision desc);
