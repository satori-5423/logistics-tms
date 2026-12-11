create table if not exists mdm.service_area (
  id uuid primary key,
  tenant_id uuid not null,
  carrier_id uuid not null,
  city text not null,
  region text not null,
  radius_km numeric(8, 2) not null check (radius_km > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, carrier_id, city, region)
);

create index if not exists service_area_carrier_idx
  on mdm.service_area (tenant_id, carrier_id, active);
