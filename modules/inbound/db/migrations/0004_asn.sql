-- Advance ship notices (ASN) and their expected lines.
-- Received quantities are tracked per line; stock itself is written through
-- StockPort.receiveStock, never directly by these tables.

create table if not exists inbound.asn (
  id uuid primary key,
  tenant_id uuid not null,
  asn_no text not null,
  warehouse_id uuid not null,
  supplier_name text not null,
  expected_at timestamptz not null,
  status text not null default 'EXPECTED',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, asn_no),
  constraint asn_status_valid check (status in ('EXPECTED', 'PARTIAL', 'RECEIVED', 'CANCELLED'))
);

create table if not exists inbound.asn_line (
  id uuid primary key,
  tenant_id uuid not null,
  asn_id uuid not null references inbound.asn(id) on delete cascade,
  line_no integer not null,
  item_id uuid not null,
  quantity integer not null,
  received_quantity integer not null default 0,
  batch text not null default '',
  expiry_date date,
  unique (asn_id, line_no),
  constraint asn_line_quantity_positive check (quantity > 0),
  constraint asn_line_received_range check (received_quantity >= 0 and received_quantity <= quantity)
);

create index if not exists asn_tenant_warehouse_idx
  on inbound.asn (tenant_id, warehouse_id, expected_at desc);

create index if not exists asn_line_asn_idx
  on inbound.asn_line (tenant_id, asn_id, line_no);
