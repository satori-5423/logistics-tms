create table if not exists mdm.change_request (
  id uuid primary key,
  tenant_id uuid not null,
  entity_type text not null check (entity_type in ('customer', 'item', 'carrier')),
  entity_id uuid not null,
  changes jsonb not null check (jsonb_typeof(changes) = 'object' and changes <> '{}'::jsonb),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  proposed_by uuid not null,
  reviewed_by uuid,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists change_request_status_idx
  on mdm.change_request (tenant_id, status, created_at desc);
