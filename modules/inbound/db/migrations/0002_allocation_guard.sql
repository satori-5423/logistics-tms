-- Storage-level guard against overselling. Allocation is also protected by row
-- locks in inbound.stock, but the constraint makes an over-allocation impossible
-- even if a future code path forgets the lock.

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'stock_qty_on_hand_non_negative'
       and conrelid = 'inbound.stock'::regclass
  ) then
    alter table inbound.stock
      add constraint stock_qty_on_hand_non_negative check (qty_on_hand >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'stock_qty_allocated_in_range'
       and conrelid = 'inbound.stock'::regclass
  ) then
    alter table inbound.stock
      add constraint stock_qty_allocated_in_range
      check (qty_allocated >= 0 and qty_allocated <= qty_on_hand);
  end if;
end
$$;
