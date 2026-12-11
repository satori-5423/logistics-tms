-- Allocation strategy configuration.
-- warehouse_id = null is the tenant default; a warehouse id overrides it.
-- Two partial unique indexes because PostgreSQL treats NULL values as distinct
-- in a regular unique constraint.

create table if not exists inbound.allocation_policy (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid,
  strategy text not null,
  updated_at timestamptz not null default now(),
  constraint allocation_policy_strategy_valid check (strategy in ('FEFO', 'FIFO', 'LIFO'))
);

create unique index if not exists allocation_policy_tenant_default_key
  on inbound.allocation_policy (tenant_id)
  where warehouse_id is null;

create unique index if not exists allocation_policy_tenant_warehouse_key
  on inbound.allocation_policy (tenant_id, warehouse_id)
  where warehouse_id is not null;
