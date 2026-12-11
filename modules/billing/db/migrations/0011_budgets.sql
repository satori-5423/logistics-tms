-- Budgets are matched to actuals by currency and period. Amounts are stored in
-- minor currency units.

create table if not exists billing.budget (
  id uuid primary key,
  tenant_id uuid not null,
  period_from date not null,
  period_to date not null,
  currency text not null,
  amount integer not null check (amount >= 0),
  note text,
  created_at timestamptz not null default now(),
  unique (tenant_id, period_from, period_to, currency),
  check (period_from <= period_to)
);

create index if not exists budget_period_idx
  on billing.budget (tenant_id, period_from, period_to, currency);
