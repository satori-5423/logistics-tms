create schema if not exists inbound;

create table if not exists inbound.stock (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  batch text not null default '',
  expiry_date date,
  qty_on_hand integer not null default 0,
  qty_allocated integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, warehouse_id, item_id, batch)
);

create table if not exists inbound.allocation (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null,
  stock_id uuid not null references inbound.stock(id) on delete cascade,
  quantity integer not null,
  created_at timestamptz not null default now()
);

create index if not exists allocation_order_idx on inbound.allocation (tenant_id, order_id);
