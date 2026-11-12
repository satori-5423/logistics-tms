create table if not exists orders.order_template (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  customer_id uuid not null,
  warehouse_id uuid not null,
  cadence text not null check (cadence in ('DAILY', 'WEEKLY', 'MONTHLY')),
  next_run_on date not null,
  payload jsonb not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create index if not exists order_template_due_idx
  on orders.order_template (tenant_id, active, next_run_on);
