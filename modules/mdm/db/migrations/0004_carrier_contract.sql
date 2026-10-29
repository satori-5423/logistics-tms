create table if not exists mdm.carrier_contract (
  id uuid primary key,
  tenant_id uuid not null,
  carrier_id uuid not null,
  contract_no text not null,
  valid_from date not null,
  valid_to date not null,
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, contract_no),
  check (valid_from <= valid_to)
);

create index if not exists carrier_contract_carrier_idx
  on mdm.carrier_contract (tenant_id, carrier_id, archived_at);
