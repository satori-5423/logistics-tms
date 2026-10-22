-- Historical charges created before customer scoping can have customer_id null.
-- The partial index supports statement generation's backfill query, which
-- resolves them through TransportPort before aggregating a customer statement.
create index if not exists charge_unassigned_idx
  on billing.charge (tenant_id, created_at)
  where customer_id is null;
