-- Ordered stops of a multi-stop waybill. A vehicle visits the stops in
-- `sequence` order and each stop records its own arrival/departure status.

create table if not exists transport.waybill_stop (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  sequence integer not null,
  city text not null,
  address text,
  planned_at timestamptz,
  status text not null default 'PLANNED',
  created_at timestamptz not null default now(),
  constraint waybill_stop_sequence_check check (sequence >= 0),
  constraint waybill_stop_status_check check (status in ('PLANNED', 'ARRIVED', 'DEPARTED')),
  constraint waybill_stop_waybill_sequence_key unique (tenant_id, waybill_no, sequence)
);

create index if not exists waybill_stop_waybill_idx
  on transport.waybill_stop (tenant_id, waybill_no, sequence);
