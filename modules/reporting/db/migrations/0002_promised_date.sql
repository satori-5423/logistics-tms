-- OTIF needs the carrier's promised delivery date captured at ship time.
alter table reporting.order_fact
  add column if not exists promised_date date;

create index if not exists order_fact_promised_idx
  on reporting.order_fact (tenant_id, promised_date);
