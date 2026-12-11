-- Customer disputes against issued invoices, optionally tied to one charge
-- line. A dispute moves OPEN -> UNDER_REVIEW -> ACCEPTED/REJECTED.

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'charge_tenant_id_key'
       and conrelid = 'billing.charge'::regclass
  ) then
    alter table billing.charge
      add constraint charge_tenant_id_key unique (tenant_id, id);
  end if;
end $$;

create table if not exists billing.dispute (
  id uuid primary key,
  tenant_id uuid not null,
  invoice_id uuid not null,
  charge_id uuid,
  reason text not null,
  status text not null default 'OPEN'
    check (status in ('OPEN', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED')),
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, invoice_id)
    references billing.invoice (tenant_id, id) on delete cascade,
  foreign key (tenant_id, charge_id)
    references billing.charge (tenant_id, id)
);

create index if not exists dispute_lookup_idx
  on billing.dispute (tenant_id, status, created_at desc);

create index if not exists dispute_invoice_idx
  on billing.dispute (tenant_id, invoice_id, created_at desc);
