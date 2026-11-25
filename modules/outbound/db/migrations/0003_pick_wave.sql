create table if not exists outbound.pick_wave (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  status text not null default 'OPEN'
    check (status in ('OPEN', 'PICKING', 'COMPLETED', 'CANCELLED')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz
);

create index if not exists pick_wave_tenant_status_idx
  on outbound.pick_wave (tenant_id, status, created_at desc);

create table if not exists outbound.pick_wave_shipment (
  wave_id uuid not null references outbound.pick_wave(id) on delete cascade,
  shipment_id uuid not null references outbound.shipment(id) on delete cascade,
  primary key (wave_id, shipment_id)
);

create index if not exists pick_wave_shipment_shipment_idx
  on outbound.pick_wave_shipment (shipment_id);
