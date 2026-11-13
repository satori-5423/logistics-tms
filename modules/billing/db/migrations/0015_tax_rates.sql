-- Tax rates are tenant-scoped and selected by explicit id or by country/region
-- specificity. This round only stores configuration and previews tax; invoices
-- are untouched.

create table if not exists billing.tax_rate (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  country text,
  region text,
  rate_bp integer not null check (rate_bp between 0 and 10000),
  inclusive boolean not null default false,
  effective_from date not null,
  effective_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, name),
  check (effective_to is null or effective_from <= effective_to)
);

create index if not exists tax_rate_lookup_idx
  on billing.tax_rate (tenant_id, active, country, region, effective_from desc);
