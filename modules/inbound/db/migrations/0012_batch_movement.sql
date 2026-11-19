-- Batch movement ledger used by the inbound traceability endpoint.
-- quantity is signed: positive for stock coming in, negative for stock going out.

create table if not exists inbound.batch_movement (
  id uuid primary key,
  tenant_id uuid not null,
  batch text not null,
  item_id uuid not null,
  warehouse_id uuid not null,
  quantity integer not null,
  kind text not null,
  reference_type text,
  reference_id uuid,
  occurred_at timestamptz not null default now(),
  constraint batch_movement_quantity_nonzero check (quantity <> 0),
  constraint batch_movement_kind_valid check (kind in (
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
  ))
);

create index if not exists batch_movement_lookup_idx
  on inbound.batch_movement (tenant_id, batch, occurred_at asc);

create index if not exists batch_movement_item_idx
  on inbound.batch_movement (tenant_id, item_id, occurred_at asc);

-- Keep the constraint current when this file is re-applied (tests and local DBs).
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
