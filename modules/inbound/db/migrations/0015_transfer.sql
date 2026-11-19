-- Inter-warehouse transfers. DRAFT -> IN_TRANSIT -> RECEIVED, or DRAFT ->
-- CANCELLED. Source stock is consumed on dispatch and destination stock is
-- created on receive; the batch ledger records TRANSFER_OUT/TRANSFER_IN.

create table if not exists inbound.transfer (
  id uuid primary key,
  tenant_id uuid not null,
  reference text not null,
  from_warehouse_id uuid not null,
  to_warehouse_id uuid not null,
  status text not null default 'DRAFT',
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  received_at timestamptz,
  cancelled_at timestamptz,
  unique (tenant_id, reference),
  constraint transfer_warehouses_differ check (from_warehouse_id <> to_warehouse_id),
  constraint transfer_status_valid check (
    status in ('DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED')
  ),
  constraint transfer_timestamps_valid check (
    (status = 'DRAFT' and dispatched_at is null and received_at is null and cancelled_at is null)
    or (status = 'IN_TRANSIT' and dispatched_at is not null and received_at is null and cancelled_at is null)
    or (status = 'RECEIVED' and dispatched_at is not null and received_at is not null and cancelled_at is null)
    or (status = 'CANCELLED' and cancelled_at is not null and dispatched_at is null and received_at is null)
  )
);

create table if not exists inbound.transfer_line (
  id uuid primary key,
  tenant_id uuid not null,
  transfer_id uuid not null references inbound.transfer(id) on delete cascade,
  line_no integer not null,
  item_id uuid not null,
  quantity integer not null,
  batch text not null default '',
  expiry_date date,
  unique (transfer_id, line_no),
  constraint transfer_line_quantity_positive check (quantity > 0)
);

create index if not exists transfer_lookup_idx
  on inbound.transfer (tenant_id, status, created_at desc);

create index if not exists transfer_line_lookup_idx
  on inbound.transfer_line (tenant_id, transfer_id, line_no);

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
  'CYCLE_COUNT',
  'TRANSFER_OUT',
  'TRANSFER_IN'
));
