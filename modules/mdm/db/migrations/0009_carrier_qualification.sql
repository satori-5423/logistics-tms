create table if not exists mdm.carrier_qualification (
  id uuid primary key,
  tenant_id uuid not null,
  carrier_id uuid not null,
  type text not null check (type in ('LICENSE', 'INSURANCE', 'CERTIFICATE')),
  reference_no text not null,
  valid_from date not null,
  valid_to date not null,
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, carrier_id, type, reference_no),
  check (valid_from <= valid_to)
);

create index if not exists carrier_qualification_carrier_idx
  on mdm.carrier_qualification (tenant_id, carrier_id, archived_at);
