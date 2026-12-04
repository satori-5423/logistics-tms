-- Driver/dispatch messages attached to a waybill. Bodies are plain text and
-- access is controlled by the driver assignment and tenant-scoped waybill
-- lookups.
create table if not exists platform.dispatch_message (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  sender_user_id uuid not null,
  from_driver boolean not null,
  body text not null,
  created_at timestamptz not null default now(),
  check (char_length(btrim(body)) between 1 and 1000)
);

create index if not exists dispatch_message_waybill_idx
  on platform.dispatch_message (tenant_id, waybill_no, created_at, id);
