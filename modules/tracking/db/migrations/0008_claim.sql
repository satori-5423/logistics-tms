-- Customer claims (stage 1: submit, list, staff resolve). Evidence files and
-- UI follow in later issues.
create table if not exists tracking.claim (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  customer_id uuid not null,
  claim_type text not null,
  description text not null,
  amount integer,
  currency char(3),
  status text not null default 'OPEN',
  submitted_by uuid not null,
  reviewed_by uuid,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint tracking_claim_type_chk check (claim_type in ('DAMAGE', 'LOSS', 'DELAY', 'OTHER')),
  constraint tracking_claim_status_chk check (status in ('OPEN', 'ACCEPTED', 'REJECTED')),
  constraint tracking_claim_description_chk check (char_length(btrim(description)) between 1 and 2000),
  constraint tracking_claim_amount_chk check (amount is null or amount >= 0),
  constraint tracking_claim_amount_currency_chk check ((amount is null) = (currency is null)),
  constraint tracking_claim_currency_chk check (currency is null or char_length(currency) = 3)
);

create index if not exists tracking_claim_status_idx
  on tracking.claim (tenant_id, status, created_at desc);

create index if not exists tracking_claim_customer_idx
  on tracking.claim (tenant_id, customer_id);

create index if not exists tracking_claim_waybill_idx
  on tracking.claim (tenant_id, waybill_no);
