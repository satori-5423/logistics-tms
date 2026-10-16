-- Statements group a customer's freight charges for one period, and invoices
-- are issued from locked statements. Financial lines are snapshots so a later
-- charge or rate-card change never rewrites a sent document.

create table if not exists billing.statement (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'LOCKED')),
  currency text not null,
  total_amount integer not null default 0 check (total_amount >= 0),
  charge_count integer not null default 0 check (charge_count >= 0),
  created_at timestamptz not null default now(),
  locked_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, customer_id, period_start, period_end, currency),
  check (period_start <= period_end),
  check ((status = 'LOCKED') = (locked_at is not null))
);

create index if not exists statement_lookup_idx
  on billing.statement (tenant_id, customer_id, period_start desc);

create table if not exists billing.statement_line (
  id uuid primary key,
  tenant_id uuid not null,
  statement_id uuid not null,
  charge_id uuid not null,
  order_id uuid not null,
  waybill_no text,
  description text not null,
  amount integer not null,
  currency text not null,
  charge_created_at timestamptz not null,
  unique (statement_id, charge_id),
  foreign key (tenant_id, statement_id)
    references billing.statement (tenant_id, id) on delete cascade
);

create index if not exists statement_line_statement_idx
  on billing.statement_line (statement_id);

create table if not exists billing.invoice (
  id uuid primary key,
  tenant_id uuid not null,
  statement_id uuid not null,
  invoice_no text not null,
  customer_id uuid not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'ISSUED' check (status in ('ISSUED')),
  currency text not null,
  total_amount integer not null check (total_amount >= 0),
  issued_at timestamptz not null default now(),
  unique (tenant_id, statement_id),
  unique (tenant_id, invoice_no),
  foreign key (tenant_id, statement_id)
    references billing.statement (tenant_id, id) on delete cascade
);

create index if not exists invoice_lookup_idx
  on billing.invoice (tenant_id, customer_id, issued_at desc);
