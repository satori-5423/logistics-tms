-- Delivery windows promised for a waybill. Multiple windows per waybill are
-- allowed (for example a morning and an evening slot).

create table if not exists transport.delivery_window (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text,
  created_at timestamptz not null default now(),
  constraint delivery_window_range_check check (starts_at < ends_at)
);

create index if not exists delivery_window_waybill_idx
  on transport.delivery_window (tenant_id, waybill_no, starts_at);
