create table if not exists mdm.address (
  id uuid primary key,
  tenant_id uuid not null,
  owner_type text not null check (owner_type in ('customer', 'warehouse')),
  owner_id uuid not null,
  label text not null,
  line1 text not null,
  line2 text,
  city text not null,
  postal_code text,
  country text not null,
  latitude numeric(9, 6) check (latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude between -180 and 180),
  created_at timestamptz not null default now(),
  unique (tenant_id, owner_type, owner_id, label)
);

create index if not exists address_owner_idx
  on mdm.address (tenant_id, owner_type, owner_id);
