-- Geofences and waybill entry/exit detections. Events are cascade deleted with
-- their fence: fences are configuration, not history that must outlive them.
create table if not exists tracking.geofence (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  latitude double precision not null,
  longitude double precision not null,
  radius_m double precision not null,
  created_at timestamptz not null default now()
);

create index if not exists tracking_geofence_tenant_idx
  on tracking.geofence (tenant_id, created_at desc);

create table if not exists tracking.geofence_event (
  id uuid primary key,
  tenant_id uuid not null,
  geofence_id uuid not null references tracking.geofence (id) on delete cascade,
  waybill_no text not null,
  direction text not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists tracking_geofence_event_waybill_idx
  on tracking.geofence_event (tenant_id, waybill_no, occurred_at desc);
