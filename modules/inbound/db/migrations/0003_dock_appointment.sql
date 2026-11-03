-- Dock appointments: reserved loading/unloading windows per warehouse and dock.
-- Overlap is validated by the module (advisory lock + range query) because the
-- deployment may not have btree_gist available for an exclusion constraint.

create table if not exists inbound.dock_appointment (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  dock_code text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  carrier_name text,
  waybill_no text,
  status text not null default 'BOOKED',
  created_at timestamptz not null default now(),
  constraint dock_appointment_range_valid check (starts_at < ends_at),
  constraint dock_appointment_status_valid check (status in ('BOOKED', 'CANCELLED'))
);

create index if not exists dock_appointment_lookup_idx
  on inbound.dock_appointment (tenant_id, warehouse_id, dock_code, starts_at)
  where status = 'BOOKED';
