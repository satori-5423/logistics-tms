-- Kit (bundle) definitions. Assembling consumes components and produces the
-- kit item; disassembling does the reverse. Stock is moved on inbound.stock.

create table if not exists inbound.kit (
  id uuid primary key,
  tenant_id uuid not null,
  kit_item_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, kit_item_id)
);

create table if not exists inbound.kit_component (
  id uuid primary key,
  tenant_id uuid not null,
  kit_id uuid not null references inbound.kit(id) on delete cascade,
  item_id uuid not null,
  quantity integer not null,
  unique (kit_id, item_id),
  constraint kit_component_quantity_positive check (quantity > 0)
);

create index if not exists kit_component_lookup_idx
  on inbound.kit_component (tenant_id, kit_id);
