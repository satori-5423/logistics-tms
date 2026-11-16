-- Statement schedules describe when draft statements should be generated. An
-- external scheduler calls the generate-due endpoint; this table only stores
-- the cadence and next run date. A null customer means all customers.

create table if not exists billing.statement_schedule (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid,
  cadence text not null check (cadence in ('WEEKLY', 'MONTHLY')),
  next_run_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Postgres treats nulls as distinct in a plain unique constraint, so coalesce
-- the all-customers scope into a sentinel to keep customer+cadence unique.
create unique index if not exists statement_schedule_scope_uniq
  on billing.statement_schedule (
    tenant_id,
    coalesce(customer_id, '00000000-0000-0000-0000-000000000000'::uuid),
    cadence
  );

create index if not exists statement_schedule_due_idx
  on billing.statement_schedule (tenant_id, active, next_run_on);
