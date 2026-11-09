-- Rate card versioning and approval workflow. Existing cards become ACTIVE
-- version 1, preserving current pricing behaviour.

alter table billing.rate_card add column if not exists version integer not null default 1;
alter table billing.rate_card add column if not exists status text not null default 'ACTIVE';

alter table billing.rate_card drop constraint if exists rate_card_status_check;
alter table billing.rate_card add constraint rate_card_status_check
  check (status in ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'ARCHIVED'));

create index if not exists rate_card_status_idx
  on billing.rate_card (tenant_id, status, customer_id);
