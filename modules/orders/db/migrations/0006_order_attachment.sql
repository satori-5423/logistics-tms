create table if not exists orders.order_attachment (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null references orders.sales_order(id) on delete cascade,
  file_id uuid not null,
  kind text not null check (kind in ('CONTRACT', 'PACKING_LIST', 'OTHER')),
  created_at timestamptz not null default now(),
  unique (tenant_id, order_id, file_id)
);

create index if not exists order_attachment_order_idx
  on orders.order_attachment (tenant_id, order_id);
