-- Unit cost per stock row, stored in minor units of the currency.
-- The row is keyed by stock_id and removed with the stock row.

create table if not exists inbound.stock_cost (
  stock_id uuid primary key references inbound.stock(id) on delete cascade,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  unit_cost integer not null,
  currency char(3) not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stock_cost_unit_cost_non_negative check (unit_cost >= 0),
  constraint stock_cost_currency_valid check (currency ~ '^[A-Z]{3}$')
);

create index if not exists stock_cost_lookup_idx
  on inbound.stock_cost (tenant_id, warehouse_id, item_id);
