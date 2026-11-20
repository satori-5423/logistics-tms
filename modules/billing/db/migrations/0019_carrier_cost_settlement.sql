-- Settlement status for carrier costs. Every cost starts PENDING; status moves
-- through approval and payment while keeping the original cost row immutable.

create table if not exists billing.carrier_cost_settlement (
  cost_id uuid primary key,
  tenant_id uuid not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'APPROVED', 'PAID', 'DISPUTED')),
  approved_at timestamptz,
  approved_by uuid,
  paid_at timestamptz,
  payment_reference text,
  updated_at timestamptz not null default now(),
  foreign key (cost_id) references billing.carrier_cost (id) on delete cascade
);

create index if not exists carrier_cost_settlement_status_idx
  on billing.carrier_cost_settlement (tenant_id, status);

insert into billing.carrier_cost_settlement (cost_id, tenant_id, status)
select id, tenant_id, 'PENDING'
  from billing.carrier_cost
on conflict (cost_id) do nothing;
