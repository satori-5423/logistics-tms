-- Rate cards and rules, plus the pricing snapshot stored on every charge.
-- A card is either customer-specific (customer_id set) or tenant-default
-- (customer_id null). A rule always belongs to exactly one card.

create table if not exists billing.rate_card (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  customer_id uuid,
  active boolean not null default true,
  effective_from date,
  effective_to date,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (effective_from is null or effective_to is null or effective_from <= effective_to)
);

create index if not exists rate_card_lookup_idx
  on billing.rate_card (tenant_id, active, customer_id);

create table if not exists billing.rate_rule (
  id uuid primary key,
  tenant_id uuid not null,
  rate_card_id uuid not null,
  name text not null,
  priority integer not null default 0,
  origin_city text,
  destination_city text,
  basis text not null check (basis in ('WEIGHT', 'VOLUME', 'PIECE', 'FLAT')),
  unit_price integer not null check (unit_price >= 0),
  currency text not null default 'CNY',
  minimum_charge integer not null default 0 check (minimum_charge >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, rate_card_id)
    references billing.rate_card (tenant_id, id) on delete cascade
);

create index if not exists rate_rule_lookup_idx
  on billing.rate_rule (tenant_id, rate_card_id, active, priority desc);

-- Charge traceability. rate_card_id / rate_rule_id are historical snapshots:
-- they intentionally have no foreign key so a later configuration change never
-- rewrites what a delivered shipment was billed with.
alter table billing.charge add column if not exists rate_card_id uuid;
alter table billing.charge add column if not exists rate_rule_id uuid;
alter table billing.charge add column if not exists basis text;
alter table billing.charge add column if not exists billable_quantity numeric(14, 4);
alter table billing.charge add column if not exists unit_price integer;
alter table billing.charge add column if not exists minimum_applied boolean not null default false;
alter table billing.charge add column if not exists charge_key text not null default 'FREIGHT';

alter table billing.charge drop constraint if exists charge_basis_check;
alter table billing.charge add constraint charge_basis_check
  check (basis is null or basis in ('WEIGHT', 'VOLUME', 'PIECE', 'FLAT'));

-- The outbox can redeliver shipment.delivered. Keep one charge per order and
-- charge kind so replaying an event never double-bills a customer.
delete from billing.charge duplicate
using billing.charge keeper
where duplicate.tenant_id = keeper.tenant_id
  and duplicate.order_id = keeper.order_id
  and duplicate.charge_key = keeper.charge_key
  and (duplicate.created_at, duplicate.id) > (keeper.created_at, keeper.id);

create unique index if not exists charge_order_key_uniq
  on billing.charge (tenant_id, order_id, charge_key);
