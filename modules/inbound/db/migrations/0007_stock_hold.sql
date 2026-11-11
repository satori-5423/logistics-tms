-- Active stock holds freeze available quantity without removing it from stock.
-- Availability is qty_on_hand - qty_allocated - sum(active holds).

create table if not exists inbound.stock_hold (
  id uuid primary key,
  tenant_id uuid not null,
  stock_id uuid not null references inbound.stock(id) on delete cascade,
  quantity integer not null,
  reason text not null,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  released_at timestamptz,
  constraint stock_hold_quantity_positive check (quantity > 0),
  constraint stock_hold_status_valid check (status in ('ACTIVE', 'RELEASED')),
  constraint stock_hold_release_time_valid check (
    (status = 'ACTIVE' and released_at is null)
    or (status = 'RELEASED' and released_at is not null)
  )
);

create index if not exists stock_hold_active_idx
  on inbound.stock_hold (tenant_id, stock_id)
  where status = 'ACTIVE';

create index if not exists stock_hold_lookup_idx
  on inbound.stock_hold (tenant_id, status, created_at desc);
