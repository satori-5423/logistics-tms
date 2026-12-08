-- Proof of delivery attachments, the delivery policy that can require them,
-- and the exception handling workflow.
create table if not exists tracking.pod (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  file_id uuid not null,
  kind text not null default 'PHOTO',
  note text,
  received_by text,
  captured_at timestamptz,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists tracking_pod_waybill_idx
  on tracking.pod (tenant_id, waybill_no, created_at desc);

create table if not exists tracking.pod_policy (
  tenant_id uuid primary key,
  require_pod_on_delivery boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists tracking.exception (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  event_id uuid,
  reason text not null,
  status text not null default 'OPEN',
  resolution text,
  note text,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists tracking_exception_waybill_idx
  on tracking.exception (tenant_id, waybill_no, opened_at desc);

create index if not exists tracking_exception_status_idx
  on tracking.exception (tenant_id, status);

-- At most one open exception per waybill; repeated EXCEPTION events only add
-- timeline data until the open one is resolved.
create unique index if not exists tracking_exception_open_uidx
  on tracking.exception (tenant_id, waybill_no)
  where status in ('OPEN', 'IN_PROGRESS');

create table if not exists tracking.exception_action (
  id uuid primary key,
  tenant_id uuid not null,
  exception_id uuid not null references tracking.exception (id),
  action text not null,
  note text,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists tracking_exception_action_idx
  on tracking.exception_action (exception_id, created_at);
