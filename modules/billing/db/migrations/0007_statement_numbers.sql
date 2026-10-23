-- Business numbers for statements. They are allocated per tenant and year so
-- finance can reference a statement without internal UUIDs. Invoices snapshot
-- the statement number they were issued from.

alter table billing.statement add column if not exists statement_no text;

create table if not exists billing.statement_sequence (
  tenant_id uuid not null,
  year integer not null,
  value integer not null default 0,
  primary key (tenant_id, year)
);

with numbered as (
  select id,
         tenant_id,
         extract(year from period_start)::int as yr,
         row_number() over (
           partition by tenant_id, extract(year from period_start)::int
           order by created_at, id
         ) as rn
    from billing.statement
   where statement_no is null
)
update billing.statement s
   set statement_no = 'ST-' || n.yr || '-' || lpad(n.rn::text, 6, '0')
  from numbered n
 where s.id = n.id;

alter table billing.statement alter column statement_no set not null;
create unique index if not exists statement_no_uniq
  on billing.statement (tenant_id, statement_no);

insert into billing.statement_sequence (tenant_id, year, value)
select tenant_id, extract(year from period_start)::int, count(*)::int
  from billing.statement
 group by tenant_id, extract(year from period_start)::int
on conflict (tenant_id, year)
do update set value = greatest(billing.statement_sequence.value, excluded.value);

alter table billing.invoice add column if not exists statement_no text;
update billing.invoice i
   set statement_no = s.statement_no
  from billing.statement s
 where i.statement_id = s.id
   and i.statement_no is null;
alter table billing.invoice alter column statement_no set not null;
