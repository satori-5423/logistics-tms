create table if not exists mdm.vehicle_type (
  id uuid primary key,
  tenant_id uuid not null,
  code text not null,
  name text not null,
  max_weight_kg numeric(12, 3) not null check (max_weight_kg > 0),
  max_volume_m3 numeric(12, 4) not null check (max_volume_m3 > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, code)
);

create index if not exists vehicle_type_active_idx
  on mdm.vehicle_type (tenant_id, active);
