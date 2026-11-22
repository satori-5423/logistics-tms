alter table orders.sales_order
  add column if not exists priority integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'sales_order_priority_check'
  ) then
    alter table orders.sales_order
      add constraint sales_order_priority_check check (priority between 0 and 100);
  end if;
end $$;
