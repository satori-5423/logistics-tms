-- Charges are scoped to the customer they belong to so the customer portal can
-- query them without reading order data from another module. Rows created
-- before this migration keep customer_id = null and stay visible to staff only.
alter table billing.charge add column if not exists customer_id uuid;

create index if not exists charge_customer_idx
  on billing.charge (tenant_id, customer_id, created_at desc);
