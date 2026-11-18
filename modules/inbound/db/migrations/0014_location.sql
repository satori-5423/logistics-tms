-- Warehouse locations and manual stock putaway. Locations are archived rather
-- than deleted; stock.location_id is nullable and cleared if a location is
-- deleted.

create table if not exists inbound.location (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  code text not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, warehouse_id, code)
);

alter table inbound.stock add column if not exists location_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'stock_location_fk'
       and conrelid = 'inbound.stock'::regclass
  ) then
    alter table inbound.stock
      add constraint stock_location_fk
      foreign key (location_id) references inbound.location(id) on delete set null;
  end if;
end
$$;

create index if not exists stock_location_idx
  on inbound.stock (tenant_id, warehouse_id, location_id);
