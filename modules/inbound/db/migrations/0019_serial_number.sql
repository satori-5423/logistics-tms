-- Serial number registry for inbound stock. Phase 1 records received serials
-- against a stock row; outbound and return linkage arrives in later phases.

create table if not exists inbound.serial_number (
  id uuid primary key,
  tenant_id uuid not null,
  stock_id uuid not null references inbound.stock(id) on delete cascade,
  warehouse_id uuid not null,
  item_id uuid not null,
  serial_no text not null,
  status text not null default 'IN_STOCK',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint serial_number_serial_no_valid check (char_length(serial_no) between 1 and 120),
  constraint serial_number_status_valid check (status in ('IN_STOCK', 'VOID')),
  constraint serial_number_tenant_serial_unique unique (tenant_id, serial_no)
);

create index if not exists serial_number_stock_idx
  on inbound.serial_number (tenant_id, stock_id, status);

create index if not exists serial_number_item_idx
  on inbound.serial_number (tenant_id, item_id, serial_no);
