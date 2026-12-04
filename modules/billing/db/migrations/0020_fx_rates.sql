-- Daily FX rates for stage 1 multi-currency support. Rates are directional;
-- stage 2 will apply them to statements and invoices.

create table if not exists billing.fx_rate (
  id uuid primary key,
  tenant_id uuid not null,
  base_currency char(3) not null,
  quote_currency char(3) not null,
  rate numeric(18, 8) not null check (rate > 0),
  effective_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, base_currency, quote_currency, effective_date),
  check (base_currency <> quote_currency)
);

create index if not exists fx_rate_lookup_idx
  on billing.fx_rate (tenant_id, base_currency, quote_currency, effective_date desc);
