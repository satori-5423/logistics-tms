create table if not exists mdm.driver (
  id uuid primary key,
  tenant_id uuid not null,
  code text not null,
  name text not null,
  phone text,
  license_no text not null,
  license_expires_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, code)
);

create index if not exists driver_expiry_idx
  on mdm.driver (tenant_id, active, license_expires_on);
