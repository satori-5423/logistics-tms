create schema if not exists billing;

create table if not exists billing.charge (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null,
  waybill_no text,
  description text not null,
  amount integer not null,
  currency text not null default 'CNY',
  created_at timestamptz not null default now()
);

create index if not exists charge_order_idx on billing.charge (tenant_id, order_id);
