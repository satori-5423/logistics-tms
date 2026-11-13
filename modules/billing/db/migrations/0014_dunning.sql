-- Dunning policies map an overdue age to a suggested collection action. This
-- round only stores policy and computes a due list; nothing is sent.

create table if not exists billing.dunning_policy (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  days_overdue integer not null check (days_overdue >= 0),
  action text not null check (action in ('NOTE', 'EMAIL', 'CALL')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create index if not exists dunning_policy_lookup_idx
  on billing.dunning_policy (tenant_id, active, days_overdue desc);
