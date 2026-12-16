-- Tenant deletion requests implement dual-control tenant erasure. The request
-- row is kept as a tombstone after execution, so it intentionally has no
-- foreign key to platform.tenant or platform.app_user.
create table if not exists platform.tenant_deletion_request (
  id uuid primary key,
  tenant_id uuid not null,
  status text not null default 'PENDING',
  reason text not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  result jsonb,
  check (status in ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED')),
  check (char_length(btrim(reason)) between 1 and 500),
  check (review_note is null or char_length(btrim(review_note)) <= 500),
  check (reviewed_at is null or reviewed_by is not null),
  check (status = 'PENDING' or (reviewed_by is not null and reviewed_at is not null)),
  check (status <> 'COMPLETED' or result is not null)
);

create unique index if not exists tenant_deletion_request_active_idx
  on platform.tenant_deletion_request (tenant_id)
  where status in ('PENDING', 'APPROVED');

create index if not exists tenant_deletion_request_tenant_requested_idx
  on platform.tenant_deletion_request (tenant_id, requested_at desc);
