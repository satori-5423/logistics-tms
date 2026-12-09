-- Optional coordinates for tracking events. Old rows stay null, so the
-- migration is additive and needs no backfill.
alter table tracking.event add column if not exists latitude double precision;
alter table tracking.event add column if not exists longitude double precision;
