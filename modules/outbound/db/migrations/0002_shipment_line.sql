create table if not exists outbound.shipment_line (
  id uuid primary key,
  tenant_id uuid not null,
  shipment_id uuid not null references outbound.shipment(id) on delete cascade,
  order_line_id uuid,
  item_id uuid not null,
  item_name text not null,
  quantity integer not null check (quantity > 0),
  picked_quantity integer not null default 0 check (picked_quantity >= 0),
  packed_quantity integer not null default 0 check (packed_quantity >= 0),
  created_at timestamptz not null default now()
);

create index if not exists shipment_line_shipment_idx
  on outbound.shipment_line (tenant_id, shipment_id, created_at);
