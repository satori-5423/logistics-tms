-- One-time pickup codes and the proof recorded when a driver collects a
-- waybill. Codes are consumed atomically with the proof insert.

create table if not exists transport.pickup_code (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  code text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists pickup_code_waybill_idx
  on transport.pickup_code (tenant_id, waybill_no, created_at desc);

create table if not exists transport.pickup_proof (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  code text not null,
  photo_file_id uuid,
  received_by text,
  captured_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint pickup_proof_waybill_key unique (tenant_id, waybill_no)
);
