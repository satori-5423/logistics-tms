create schema if not exists mdm;

create table if not exists mdm.customer (
  id uuid primary key,
  tenant_id uuid not null,
  code text not null,
  name text not null,
  contact_name text,
  contact_phone text,
  email text,
  city text,
  created_at timestamptz not null default now(),
  unique (tenant_id, code)
);

create table if not exists mdm.warehouse (
  id uuid primary key,
  tenant_id uuid not null,
  code text not null,
  name text not null,
  city text not null,
  address text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, code)
);

create table if not exists mdm.carrier (
  id uuid primary key,
  tenant_id uuid not null,
  code text not null,
  name text not null,
  service_level text not null default 'STANDARD',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, code)
);

create table if not exists mdm.item (
  id uuid primary key,
  tenant_id uuid not null,
  sku text not null,
  name text not null,
  unit text not null default 'PCS',
  weight_kg numeric(12, 3) not null default 0,
  volume_m3 numeric(12, 4) not null default 0,
  batch_tracked boolean not null default false,
  expiry_tracked boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, sku)
);
