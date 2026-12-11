create table if not exists mdm.customer_version (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null references mdm.customer(id) on delete cascade,
  version integer not null,
  code text not null,
  name text not null,
  contact_name text,
  contact_phone text,
  email text,
  city text,
  effective_from date not null,
  effective_to date,
  created_at timestamptz not null default now(),
  unique (tenant_id, customer_id, effective_from),
  unique (tenant_id, customer_id, version),
  check (effective_to is null or effective_to > effective_from)
);

create index if not exists customer_version_effective_idx
  on mdm.customer_version (tenant_id, customer_id, effective_from desc);

insert into mdm.customer_version
  (id, tenant_id, customer_id, version, code, name, contact_name, contact_phone, email, city, effective_from, effective_to)
select gen_random_uuid(),
       c.tenant_id,
       c.id,
       1,
       c.code,
       c.name,
       c.contact_name,
       c.contact_phone,
       c.email,
       c.city,
       date '1970-01-01',
       null
  from mdm.customer c
 where not exists (
   select 1 from mdm.customer_version v
    where v.tenant_id = c.tenant_id and v.customer_id = c.id
 );
