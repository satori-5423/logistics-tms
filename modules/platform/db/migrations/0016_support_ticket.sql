-- Customer support tickets and their message thread.
create table if not exists platform.support_ticket (
  id uuid primary key,
  tenant_id uuid not null,
  customer_id uuid not null,
  subject text not null,
  status text not null default 'OPEN',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(btrim(subject)) between 1 and 200),
  check (status in ('OPEN', 'RESOLVED', 'CLOSED'))
);

create index if not exists support_ticket_status_idx
  on platform.support_ticket (tenant_id, status, updated_at desc);

create index if not exists support_ticket_customer_idx
  on platform.support_ticket (tenant_id, customer_id, updated_at desc);

create table if not exists platform.support_ticket_message (
  id uuid primary key,
  tenant_id uuid not null,
  ticket_id uuid not null references platform.support_ticket(id) on delete cascade,
  sender_user_id uuid not null,
  from_customer boolean not null,
  body text not null,
  created_at timestamptz not null default now(),
  check (char_length(btrim(body)) between 1 and 4000)
);

create index if not exists support_ticket_message_ticket_idx
  on platform.support_ticket_message (tenant_id, ticket_id, created_at, id);
