-- Cold chain temperature policy and readings. Alerts are derived at read
-- time, so no alert table is needed.
create table if not exists tracking.temperature_policy (
  tenant_id uuid primary key,
  min_c numeric not null,
  max_c numeric not null,
  updated_at timestamptz not null default now()
);

create table if not exists tracking.temperature_reading (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  celsius numeric not null,
  recorded_at timestamptz not null,
  location text,
  created_at timestamptz not null default now()
);

create index if not exists tracking_temperature_reading_idx
  on tracking.temperature_reading (tenant_id, waybill_no, recorded_at desc);
