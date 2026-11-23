-- Customer-owned dock appointments. customer_id is nullable so existing staff
-- appointments and API behavior remain valid.

alter table inbound.dock_appointment add column if not exists customer_id uuid;

create index if not exists dock_appointment_customer_idx
  on inbound.dock_appointment (tenant_id, customer_id, starts_at);
