create table if not exists mdm.carrier_rate (
  id uuid primary key,
  tenant_id uuid not null,
  carrier_id uuid not null,
  origin_city text not null,
  destination_city text not null,
  service_level text not null default 'STANDARD',
  transit_days integer not null default 3 check (transit_days > 0),
  amount integer not null check (amount >= 0),
  currency text not null default 'CNY',
  valid_from date,
  valid_to date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists carrier_rate_lane_idx
  on mdm.carrier_rate (tenant_id, lower(origin_city), lower(destination_city), active);
