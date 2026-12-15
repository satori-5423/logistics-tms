-- Dangerous goods flag on waybills. A waybill created with dangerousGoods
-- requires the selected carrier to hold an active HAZMAT qualification.

alter table transport.waybill
  add column if not exists dangerous_goods boolean not null default false;
