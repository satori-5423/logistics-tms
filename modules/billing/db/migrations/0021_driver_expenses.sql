-- Driver-submitted expenses against an assigned waybill. Finance reviews each
-- submitted row; amounts are minor units in the submitted currency.

create table if not exists billing.driver_expense (
  id uuid primary key,
  tenant_id uuid not null,
  waybill_no text not null,
  driver_user_id uuid not null,
  category text not null check (category in ('TOLL', 'FUEL', 'PARKING', 'OTHER')),
  amount integer not null check (amount > 0),
  currency char(3) not null default 'CNY' check (currency ~ '^[A-Z]{3}$'),
  incurred_on date not null,
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reviewed_by uuid,
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists driver_expense_status_idx
  on billing.driver_expense (tenant_id, status, created_at desc);

create index if not exists driver_expense_waybill_idx
  on billing.driver_expense (tenant_id, waybill_no);
