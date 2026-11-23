-- Location zones/capacity and per-item recommended putaway zones.

alter table inbound.location add column if not exists zone text not null default '';
alter table inbound.location add column if not exists capacity integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'location_capacity_nonnegative'
       and conrelid = 'inbound.location'::regclass
  ) then
    alter table inbound.location
      add constraint location_capacity_nonnegative check (capacity is null or capacity >= 0);
  end if;
end
$$;

create table if not exists inbound.item_zone_rule (
  tenant_id uuid not null,
  item_id uuid not null,
  zone text not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, item_id)
);
