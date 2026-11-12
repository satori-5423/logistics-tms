-- Cost allocation rules select the basis used to spread a shared cost across
-- shipment lines. Rule names are unique per tenant; archiving keeps history.

create table if not exists billing.cost_allocation_rule (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  basis text not null check (basis in ('WEIGHT', 'VOLUME', 'PIECE')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create index if not exists cost_allocation_rule_lookup_idx
  on billing.cost_allocation_rule (tenant_id, active, created_at desc);
