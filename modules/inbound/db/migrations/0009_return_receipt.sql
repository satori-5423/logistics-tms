-- Customer return receipts and their lines. Lines start without a disposition
-- and are disposed (GOOD/SCRAP/REPAIR) in one RECEIVED -> DISPOSED step.

create table if not exists inbound.return_receipt (
  id uuid primary key,
  tenant_id uuid not null,
  return_no text not null,
  customer_id uuid,
  original_order_no text,
  warehouse_id uuid not null,
  status text not null default 'RECEIVED',
  created_at timestamptz not null default now(),
  disposed_at timestamptz,
  unique (tenant_id, return_no),
  constraint return_receipt_status_valid check (status in ('RECEIVED', 'DISPOSED')),
  constraint return_receipt_disposed_valid check (
    (status = 'RECEIVED' and disposed_at is null)
    or (status = 'DISPOSED' and disposed_at is not null)
  )
);

create table if not exists inbound.return_line (
  id uuid primary key,
  tenant_id uuid not null,
  return_id uuid not null references inbound.return_receipt(id) on delete cascade,
  line_no integer not null,
  item_id uuid not null,
  quantity integer not null,
  batch text not null default '',
  expiry_date date,
  disposition text,
  unique (return_id, line_no),
  constraint return_line_quantity_positive check (quantity > 0),
  constraint return_line_disposition_valid check (
    disposition is null or disposition in ('GOOD', 'SCRAP', 'REPAIR')
  )
);

create index if not exists return_receipt_lookup_idx
  on inbound.return_receipt (tenant_id, status, created_at desc);

create index if not exists return_line_lookup_idx
  on inbound.return_line (tenant_id, return_id, line_no);
