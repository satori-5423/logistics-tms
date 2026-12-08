-- Per-tenant retention windows for platform-owned data. A missing row means
-- the entity is not cleaned for that tenant.
create table if not exists platform.retention_policy (
  tenant_id uuid not null references platform.tenant(id) on delete cascade,
  entity text not null,
  retain_days integer not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, entity),
  check (retain_days between 1 and 36500),
  check (entity in (
    'audit_logs',
    'notifications',
    'outbox',
    'dispatch_messages',
    'support_tickets',
    'webhook_deliveries'
  ))
);
