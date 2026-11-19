-- Index-based surcharges: a named monthly index supplies a percentage that
-- percent surcharge rules can use at delivery time. Existing fixed rules keep
-- their amount and behaviour.

create table if not exists billing.index_rate (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  period date not null,
  percent_bp integer not null check (percent_bp between 1 and 10000),
  created_at timestamptz not null default now(),
  unique (tenant_id, name, period)
);

create index if not exists index_rate_lookup_idx
  on billing.index_rate (tenant_id, name, period desc);

alter table billing.surcharge_rule add column if not exists kind text not null default 'FIXED';
alter table billing.surcharge_rule add column if not exists percent_bp integer;
alter table billing.surcharge_rule add column if not exists index_name text;

alter table billing.surcharge_rule drop constraint if exists surcharge_rule_amount_check;
alter table billing.surcharge_rule alter column amount drop not null;
alter table billing.surcharge_rule alter column currency drop not null;

alter table billing.surcharge_rule drop constraint if exists surcharge_rule_kind_check;
alter table billing.surcharge_rule add constraint surcharge_rule_kind_check check (
  (
    kind = 'FIXED'
    and amount is not null
    and amount > 0
    and currency is not null
    and percent_bp is null
    and index_name is null
  )
  or
  (
    kind = 'PERCENT'
    and amount is null
    and currency is null
    and (
      (index_name is null and percent_bp between 1 and 10000)
      or
      (index_name is not null and btrim(index_name) <> '' and percent_bp is null)
    )
  )
);
