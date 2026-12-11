create table if not exists mdm.item_attachment (
  id uuid primary key,
  tenant_id uuid not null,
  item_id uuid not null,
  file_id uuid not null,
  kind text not null check (kind in ('IMAGE', 'SPEC', 'OTHER')),
  created_at timestamptz not null default now(),
  unique (tenant_id, item_id, file_id)
);

create index if not exists item_attachment_item_idx
  on mdm.item_attachment (tenant_id, item_id);
