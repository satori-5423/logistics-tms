-- Serial lifecycle: expand statuses and record an append-only history table.
-- Existing serial rows get an IN_STOCK event at their creation time when no
-- such event exists yet.

alter table inbound.serial_number drop constraint if exists serial_number_status_valid;
alter table inbound.serial_number add constraint serial_number_status_valid
  check (status in ('IN_STOCK', 'OUTBOUND', 'RETURNED', 'VOID'));

create table if not exists inbound.serial_number_event (
  id uuid primary key,
  tenant_id uuid not null,
  serial_id uuid not null references inbound.serial_number(id) on delete cascade,
  status text not null,
  reference text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint serial_number_event_status_valid
    check (status in ('IN_STOCK', 'OUTBOUND', 'RETURNED', 'VOID')),
  constraint serial_number_event_reference_valid
    check (reference is null or char_length(btrim(reference)) <= 120)
);

create index if not exists serial_number_event_lookup_idx
  on inbound.serial_number_event (tenant_id, serial_id, occurred_at, id);

insert into inbound.serial_number_event (id, tenant_id, serial_id, status, reference, occurred_at)
select gen_random_uuid(), s.tenant_id, s.id, 'IN_STOCK', null, s.created_at
from inbound.serial_number s
where not exists (
  select 1
  from inbound.serial_number_event e
  where e.serial_id = s.id and e.status = 'IN_STOCK'
);
