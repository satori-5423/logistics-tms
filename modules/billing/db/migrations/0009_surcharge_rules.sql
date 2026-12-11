-- Customer/route-specific surcharges. Every matching active rule becomes its
-- own charge line with a note, independent from the base freight charge.

create table if not exists billing.surcharge_rule (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid,
  origin_city text,
  destination_city text,
  amount integer not null check (amount > 0),
  currency text not null,
  valid_from date,
  valid_to date,
  note text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (valid_from is null or valid_to is null or valid_from <= valid_to)
);

create index if not exists surcharge_rule_lookup_idx
  on billing.surcharge_rule (tenant_id, active, customer_id);
