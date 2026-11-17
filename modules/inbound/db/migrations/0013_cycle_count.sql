-- Cycle count tasks and their counted lines. Expected quantities are a snapshot
-- of qty_on_hand at creation; approving applies counted - expected to stock.

create table if not exists inbound.cycle_count (
  id uuid primary key,
  tenant_id uuid not null,
  warehouse_id uuid not null,
  status text not null default 'DRAFT',
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint cycle_count_status_valid check (
    status in ('DRAFT', 'COUNTING', 'REVIEW', 'COMPLETED', 'CANCELLED')
  ),
  constraint cycle_count_completed_valid check (
    (status = 'COMPLETED' and completed_at is not null)
    or (status <> 'COMPLETED' and completed_at is null)
  )
);

create table if not exists inbound.cycle_count_line (
  id uuid primary key,
  tenant_id uuid not null,
  cycle_count_id uuid not null references inbound.cycle_count(id) on delete cascade,
  stock_id uuid not null references inbound.stock(id) on delete cascade,
  item_id uuid not null,
  batch text not null default '',
  expected_qty integer not null,
  counted_qty integer,
  difference integer,
  unique (cycle_count_id, stock_id),
  constraint cycle_count_line_expected_nonnegative check (expected_qty >= 0),
  constraint cycle_count_line_counted_nonnegative check (counted_qty is null or counted_qty >= 0),
  constraint cycle_count_line_difference_valid check (
    (counted_qty is null and difference is null)
    or (counted_qty is not null and difference = counted_qty - expected_qty)
  )
);

create index if not exists cycle_count_lookup_idx
  on inbound.cycle_count (tenant_id, status, created_at desc);

create index if not exists cycle_count_line_lookup_idx
  on inbound.cycle_count_line (tenant_id, cycle_count_id, item_id);

-- Cycle count approvals also change batch quantities; keep the movement kind
-- constraint current for traceability.
alter table inbound.batch_movement drop constraint if exists batch_movement_kind_valid;
alter table inbound.batch_movement add constraint batch_movement_kind_valid check (kind in (
  'RECEIVE',
  'ASN_RECEIVE',
  'ADJUSTMENT',
  'RETURN_GOOD',
  'KIT_ASSEMBLE_CONSUME',
  'KIT_ASSEMBLE_PRODUCE',
  'KIT_DISASSEMBLE_CONSUME',
  'KIT_DISASSEMBLE_PRODUCE',
  'ALLOCATION_COMMIT',
  'CYCLE_COUNT'
));
