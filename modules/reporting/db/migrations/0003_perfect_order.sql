-- Perfect order rate needs exception history per order. Tracking exceptions are
-- counted on order_fact; perfect orders are delivered on time with none.
alter table reporting.order_fact
  add column if not exists exception_count integer not null default 0,
  add column if not exists last_exception_at timestamptz;

create index if not exists order_fact_exception_idx
  on reporting.order_fact (tenant_id, last_exception_at);
