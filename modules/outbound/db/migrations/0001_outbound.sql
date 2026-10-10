create schema if not exists outbound;

create table if not exists outbound.shipment (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null,
  warehouse_id uuid not null,
  status text not null default 'CREATED',
  waybill_no text,
  created_at timestamptz not null default now(),
  unique (tenant_id, order_id)
);
