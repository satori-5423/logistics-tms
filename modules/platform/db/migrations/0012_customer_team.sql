-- Customer team administration. A customer can have multiple portal users;
-- customer admins may create and deactivate users of the same customer.
alter table platform.app_user
  add column if not exists customer_admin boolean not null default false;

create index if not exists app_user_customer_idx
  on platform.app_user (tenant_id, customer_id, active)
  where customer_id is not null;
