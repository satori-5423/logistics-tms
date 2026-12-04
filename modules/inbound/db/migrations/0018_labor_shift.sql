-- Warehouse labor shifts. ended_at null means the shift is still open.
-- Overlap is validated by the module under an advisory lock per worker.

create table if not exists inbound.labor_shift (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  worker_name text not null,
  role text not null default 'OTHER',
  started_at timestamptz not null,
  ended_at timestamptz,
  note text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint labor_shift_worker_name_valid check (char_length(worker_name) between 1 and 120),
  constraint labor_shift_role_valid check (
    role in ('RECEIVER', 'PICKER', 'PACKER', 'SUPERVISOR', 'OTHER')
  ),
  constraint labor_shift_note_length check (note is null or char_length(note) <= 500),
  constraint labor_shift_range_valid check (ended_at is null or ended_at > started_at)
);

create index if not exists labor_shift_lookup_idx
  on inbound.labor_shift (tenant_id, warehouse_id, started_at desc);
