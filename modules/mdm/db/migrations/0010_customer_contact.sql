create table if not exists mdm.customer_contact (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null,
  name text not null,
  email text,
  phone text,
  title text,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists customer_contact_one_primary_idx
  on mdm.customer_contact (tenant_id, customer_id)
  where is_primary;

create index if not exists customer_contact_customer_idx
  on mdm.customer_contact (tenant_id, customer_id);
