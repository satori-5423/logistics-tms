-- Last mile delivery attempts. A successful attempt also appends a DELIVERED
-- timeline event through the existing appendEvent path.
create table if not exists tracking.delivery_attempt (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  attempted_at timestamptz not null,
  outcome text not null,
  reason text,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists tracking_delivery_attempt_waybill_idx
  on tracking.delivery_attempt (tenant_id, waybill_no, attempted_at desc);
