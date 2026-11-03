-- Credit notes (red invoices) against issued invoices. The original invoice is
-- never mutated; the cumulative credit notes may not exceed its total.

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'invoice_tenant_id_key'
       and conrelid = 'billing.invoice'::regclass
  ) then
    alter table billing.invoice
      add constraint invoice_tenant_id_key unique (tenant_id, id);
  end if;
end $$;

create table if not exists billing.credit_note (
  id uuid primary key,
  tenant_id uuid not null,
  invoice_id uuid not null,
  customer_id uuid not null,
  currency text not null,
  amount integer not null check (amount > 0),
  reason text not null,
  credit_no text not null,
  issued_at timestamptz not null default now(),
  unique (tenant_id, credit_no),
  foreign key (tenant_id, invoice_id)
    references billing.invoice (tenant_id, id) on delete cascade
);

create index if not exists credit_note_invoice_idx
  on billing.credit_note (tenant_id, invoice_id, issued_at desc);
