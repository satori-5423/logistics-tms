create schema if not exists orders;

create table if not exists orders.sales_order (
  id uuid primary key,
  tenant_id uuid not null,
  reference text not null,
  customer_id uuid not null,
  warehouse_id uuid not null,
  status text not null,
  requested_date date,
  remark text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, reference)
);

create index if not exists sales_order_customer_idx
  on orders.sales_order (tenant_id, customer_id, created_at desc);

create table if not exists orders.sales_order_line (
  id uuid primary key,
  order_id uuid not null references orders.sales_order(id) on delete cascade,
  item_id uuid not null,
  item_name text not null,
  quantity integer not null,
  batch text,
  expiry_date date
);

create index if not exists sales_order_line_order_idx
  on orders.sales_order_line (order_id);
