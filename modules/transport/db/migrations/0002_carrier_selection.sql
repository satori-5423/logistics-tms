-- Carrier selection: per tenant strategy plus the recorded decision on each waybill.

create table if not exists transport.carrier_policy (
  tenant_id uuid primary key,
  strategy text not null,
  preferred_carrier_id uuid,
  preferred_carrier_name text,
  updated_at timestamptz not null default now(),
  constraint carrier_policy_strategy_check check (strategy in ('LOWEST_PRICE', 'FASTEST', 'SPECIFIED')),
  constraint carrier_policy_preferred_check check (
    strategy <> 'SPECIFIED' or (preferred_carrier_id is not null and preferred_carrier_name is not null)
  )
);

alter table transport.waybill
  add column if not exists selection_strategy text,
  add column if not exists selection_reason text;

-- Waybills created before the selection engine always used the carrier handed
-- in by the caller, so that is what the backfill records.
update transport.waybill
   set selection_strategy = 'CALLER',
       selection_reason = 'migrated: caller supplied the carrier before carrier selection existed'
 where selection_strategy is null;

alter table transport.waybill
  alter column selection_strategy set not null,
  alter column selection_reason set not null;
