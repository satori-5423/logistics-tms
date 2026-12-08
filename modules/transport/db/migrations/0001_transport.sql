create schema if not exists transport;

create table if not exists transport.waybill (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  order_id uuid not null,
  customer_id uuid not null,
  carrier_id uuid not null,
  carrier_name text not null,
  status text not null default 'CREATED',
  origin_city text not null,
  destination_city text not null,
  estimated_delivery date,
  created_at timestamptz not null default now(),
  unique (tenant_id, waybill_no),
  unique (tenant_id, order_id)
);
