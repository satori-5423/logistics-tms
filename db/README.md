# Database

## Schema migrations

Each module owns its SQL migrations:

```
modules/*/db/migrations/*.sql
```

Apply all of them in module order:

```sh
npm run db:migrate
```

## Demo data

[`demo.sql`](demo.sql) creates the demo tenant, accounts, customers,
warehouses, carriers, items, carrier rates and stock. It is idempotent and uses
the same scrypt parameters as the platform password module.

Load it through the app toolchain:

```sh
npm run db:seed
```

Or with plain `psql` after migrations:

```sh
psql "$DATABASE_URL" -f db/demo.sql
```

Docker Compose runs migrations and this seed automatically through the
`migrate` service. The demo passwords are development-only; change them before
exposing an environment to anyone else.

## Useful queries

```sql
-- Accounts and roles
select u.username, u.customer_status, array_agg(r.role order by r.role) as roles
  from platform.app_user u
  left join platform.user_role r on r.user_id = u.id
 group by u.id, u.username, u.customer_status
 order by u.username;

-- Stock by warehouse and item
select w.code as warehouse, i.sku, i.name, s.batch, s.qty_on_hand, s.qty_allocated
  from inbound.stock s
  join mdm.warehouse w on w.id = s.warehouse_id
  join mdm.item i on i.id = s.item_id
 order by w.code, i.sku, s.batch;

-- Recent orders
select reference, status, requested_date, created_at
  from orders.sales_order
 order by created_at desc
 limit 20;
```
