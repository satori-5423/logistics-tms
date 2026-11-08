-- Replenishment min/max rules per tenant, warehouse and item.
-- active = false archives a rule without deleting its history.

create table if not exists inbound.replenishment_rule (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  min_qty integer not null,
  max_qty integer not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, warehouse_id, item_id),
  constraint replenishment_rule_range_valid check (min_qty >= 0 and max_qty > min_qty)
);

create index if not exists replenishment_rule_lookup_idx
  on inbound.replenishment_rule (tenant_id, warehouse_id, item_id)
  where active;
