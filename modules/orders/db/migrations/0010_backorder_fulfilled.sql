alter table orders.backorder drop constraint if exists backorder_status_check;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'orders.backorder'::regclass
       and conname = 'backorder_status_check'
  ) then
    alter table orders.backorder
      add constraint backorder_status_check
      check (status in ('OPEN', 'CANCELLED', 'FULFILLED'));
  end if;
end $$;
