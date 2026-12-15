create table if not exists mdm.item_version (
  id uuid primary key,
  tenant_id uuid not null,
  item_id uuid not null references mdm.item(id) on delete cascade,
  version integer not null,
  sku text not null,
  name text not null,
  unit text not null,
  weight_kg numeric(12, 3) not null default 0,
  volume_m3 numeric(12, 4) not null default 0,
  batch_tracked boolean not null default false,
  expiry_tracked boolean not null default false,
  dangerous_goods boolean not null default false,
  hazard_class text,
  un_number text,
  effective_from date not null,
  effective_to date,
  created_at timestamptz not null default now(),
  unique (tenant_id, item_id, effective_from),
  unique (tenant_id, item_id, version),
  check (effective_to is null or effective_to > effective_from)
);

create index if not exists item_version_effective_idx
  on mdm.item_version (tenant_id, item_id, effective_from desc);

create table if not exists mdm.warehouse_version (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null references mdm.warehouse(id) on delete cascade,
  version integer not null,
  code text not null,
  name text not null,
  city text not null,
  address text,
  active boolean not null default true,
  effective_from date not null,
  effective_to date,
  created_at timestamptz not null default now(),
  unique (tenant_id, warehouse_id, effective_from),
  unique (tenant_id, warehouse_id, version),
  check (effective_to is null or effective_to > effective_from)
);

create index if not exists warehouse_version_effective_idx
  on mdm.warehouse_version (tenant_id, warehouse_id, effective_from desc);

insert into mdm.item_version
  (id, tenant_id, item_id, version, sku, name, unit, weight_kg, volume_m3,
   batch_tracked, expiry_tracked, dangerous_goods, hazard_class, un_number,
   effective_from, effective_to)
select gen_random_uuid(),
       i.tenant_id,
       i.id,
       1,
       i.sku,
       i.name,
       i.unit,
       i.weight_kg,
       i.volume_m3,
       i.batch_tracked,
       i.expiry_tracked,
       i.dangerous_goods,
       i.hazard_class,
       i.un_number,
       date '1970-01-01',
       null
  from mdm.item i
 where not exists (
   select 1 from mdm.item_version v
    where v.tenant_id = i.tenant_id and v.item_id = i.id
 );

insert into mdm.warehouse_version
  (id, tenant_id, warehouse_id, version, code, name, city, address, active,
   effective_from, effective_to)
select gen_random_uuid(),
       w.tenant_id,
       w.id,
       1,
       w.code,
       w.name,
       w.city,
       w.address,
       w.active,
       date '1970-01-01',
       null
  from mdm.warehouse w
 where not exists (
   select 1 from mdm.warehouse_version v
    where v.tenant_id = w.tenant_id and v.warehouse_id = w.id
 );
