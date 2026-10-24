create schema if not exists reporting;

create table if not exists reporting.order_fact (
  tenant_id uuid not null,
  order_id uuid not null,
  customer_id uuid not null,
  reference text not null,
  warehouse_id uuid not null,
  created_at timestamptz not null,
  shipped_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  origin_city text,
  destination_city text,
  carrier_name text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, order_id)
);

create index if not exists order_fact_created_idx
  on reporting.order_fact (tenant_id, created_at);

create table if not exists reporting.revenue_fact (
  tenant_id uuid not null,
  charge_id uuid not null,
  order_id uuid not null,
  amount bigint not null,
  currency char(3) not null,
  occurred_at timestamptz not null,
  primary key (tenant_id, charge_id)
);

create index if not exists revenue_fact_order_idx
  on reporting.revenue_fact (tenant_id, order_id);
