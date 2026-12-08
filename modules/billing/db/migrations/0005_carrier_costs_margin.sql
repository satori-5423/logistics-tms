-- Carrier cost entry and a daily margin read model. Costs and revenue are
-- snapshotted inside the billing schema, so reporting never reads orders/mdm.

alter table billing.charge add column if not exists origin_city text;
alter table billing.charge add column if not exists destination_city text;
alter table billing.charge add column if not exists carrier_id uuid;
alter table billing.charge add column if not exists carrier_name text;

create table if not exists billing.carrier_cost (
  id uuid primary key,
  tenant_id uuid not null,
  order_id uuid not null,
  waybill_no text,
  carrier_id uuid,
  carrier_name text,
  customer_id uuid not null,
  origin_city text,
  destination_city text,
  amount integer not null,
  currency text not null,
  incurred_on date not null,
  description text,
  created_at timestamptz not null default now()
);

create index if not exists carrier_cost_lookup_idx
  on billing.carrier_cost (tenant_id, incurred_on desc, customer_id);

create index if not exists carrier_cost_waybill_idx
  on billing.carrier_cost (tenant_id, waybill_no);

create table if not exists billing.margin_daily (
  tenant_id uuid not null,
  customer_id uuid not null,
  origin_city text not null default '',
  destination_city text not null default '',
  period_date date not null,
  currency text not null,
  revenue_amount integer not null default 0,
  cost_amount integer not null default 0,
  charge_count integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, customer_id, origin_city, destination_city, period_date, currency)
);

create index if not exists margin_daily_period_idx
  on billing.margin_daily (tenant_id, period_date, currency);

-- Seed the read model from charges that already exist. Route is empty for
-- historical rows snapshot before the route/carrier columns were added.
insert into billing.margin_daily
  (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
   revenue_amount, cost_amount, charge_count)
select tenant_id,
       customer_id,
       coalesce(origin_city, ''),
       coalesce(destination_city, ''),
       created_at::date,
       currency,
       sum(amount),
       0,
       count(*)
  from billing.charge
 where customer_id is not null
 group by tenant_id, customer_id, coalesce(origin_city, ''), coalesce(destination_city, ''),
          created_at::date, currency
on conflict (tenant_id, customer_id, origin_city, destination_city, period_date, currency)
do update set revenue_amount = excluded.revenue_amount,
              charge_count = excluded.charge_count,
              updated_at = now();
