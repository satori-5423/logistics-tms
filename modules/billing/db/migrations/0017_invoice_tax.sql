-- Persist the tax snapshot on issued invoices. Existing rows keep zero tax and
-- no rate; the rate name is snapshotted so later rate edits never rewrite it.

alter table billing.invoice
  add column if not exists tax_amount bigint not null default 0;
alter table billing.invoice
  add column if not exists tax_rate_id uuid;
alter table billing.invoice
  add column if not exists tax_rate_name text;
