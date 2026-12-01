-- Driver assignment for waybills. A waybill has at most one driver; the driver
-- app lists the waybills assigned to the signed in user.

alter table transport.waybill
  add column if not exists driver_user_id uuid;

create index if not exists waybill_driver_idx
  on transport.waybill (tenant_id, driver_user_id);
