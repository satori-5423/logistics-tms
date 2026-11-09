create table if not exists mdm.holiday (
  id uuid primary key,
  tenant_id uuid not null,
  region text not null,
  date date not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, region, date)
);

create index if not exists holiday_date_idx
  on mdm.holiday (tenant_id, date);
