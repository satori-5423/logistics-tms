-- Stock adjustments with a simple approval workflow.
-- Approving applies `delta` to inbound.stock.qty_on_hand; availability must not
-- become negative (qty_allocated plus active holds must still be covered).

create table if not exists inbound.stock_adjustment (
  id uuid primary key,
  tenant_id uuid not null,
  stock_id uuid not null references inbound.stock(id) on delete cascade,
  delta integer not null,
  reason text not null,
  status text not null default 'PENDING',
  requested_by uuid not null,
  decided_by uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint stock_adjustment_delta_nonzero check (delta <> 0),
  constraint stock_adjustment_status_valid check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  constraint stock_adjustment_decision_valid check (
    (status = 'PENDING' and decided_by is null and decided_at is null)
    or (status in ('APPROVED', 'REJECTED') and decided_by is not null and decided_at is not null)
  )
);

create index if not exists stock_adjustment_lookup_idx
  on inbound.stock_adjustment (tenant_id, status, created_at desc);

create index if not exists stock_adjustment_stock_idx
  on inbound.stock_adjustment (tenant_id, stock_id);
