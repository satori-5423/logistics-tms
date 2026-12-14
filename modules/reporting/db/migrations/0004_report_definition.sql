-- Saved custom report definitions (dimension/source presets) for tenants.
create table if not exists reporting.report_definition (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  description text,
  source text not null check (source in ('summary', 'operations', 'kpi')),
  group_by text not null check (group_by in ('customer', 'route', 'day', 'warehouse')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name),
  check (char_length(btrim(name)) between 1 and 100),
  check (description is null or char_length(description) <= 500)
);

create index if not exists report_definition_tenant_idx
  on reporting.report_definition (tenant_id, name);
