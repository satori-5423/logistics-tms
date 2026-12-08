create schema if not exists tracking;

create table if not exists tracking.event (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  status text not null,
  location text,
  note text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists tracking_event_waybill_idx
  on tracking.event (tenant_id, waybill_no, occurred_at desc);
