create table if not exists orders.backorder (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null references orders.sales_order(id) on delete cascade,
  item_id uuid not null,
  item_name text not null,
  requested integer not null check (requested > 0),
  available integer not null check (available >= 0),
  shortfall integer not null check (shortfall > 0),
  status text not null default 'OPEN' check (status in ('OPEN', 'CANCELLED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists order_backorder_open_uidx
  on orders.backorder (tenant_id, order_id, item_id)
  where status = 'OPEN';

create index if not exists order_backorder_order_idx
  on orders.backorder (tenant_id, order_id, created_at);
