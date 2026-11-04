create table if not exists mdm.item_package (
  id uuid primary key,
  tenant_id uuid not null,
  item_id uuid not null,
  unit text not null,
  factor numeric(12, 3) not null check (factor > 0),
  barcode text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, item_id, unit)
);

create unique index if not exists item_package_one_default_idx
  on mdm.item_package (tenant_id, item_id)
  where is_default;

create index if not exists item_package_item_idx
  on mdm.item_package (tenant_id, item_id);
