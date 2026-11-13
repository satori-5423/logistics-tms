-- Allocations now expire. Existing rows get a 30 minute TTL from creation;
-- new inserts set expires_at explicitly in StockService.applyPicks.

alter table inbound.allocation add column if not exists expires_at timestamptz;

update inbound.allocation
   set expires_at = created_at + interval '30 minutes'
 where expires_at is null;

alter table inbound.allocation alter column expires_at set not null;
alter table inbound.allocation alter column expires_at set default (now() + interval '30 minutes');

create index if not exists allocation_expires_idx
  on inbound.allocation (tenant_id, expires_at);
