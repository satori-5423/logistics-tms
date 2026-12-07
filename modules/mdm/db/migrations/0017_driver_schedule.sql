create table if not exists mdm.driver_schedule (
  id uuid primary key,
  tenant_id uuid not null,
  driver_id uuid not null references mdm.driver(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  note text check (note is null or char_length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists driver_schedule_driver_idx
  on mdm.driver_schedule (tenant_id, driver_id, starts_at);
