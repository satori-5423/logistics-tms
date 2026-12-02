-- Demo tenant, accounts and master data.
--
-- Apply after all module migrations:
--   npm run db:migrate
--   npm run db:seed
--
-- The seed is idempotent: fixed ids plus "on conflict do nothing" mean it can
-- be re-run safely. Passwords use the same scrypt parameters as the platform
-- password module; change the demo passwords before exposing this anywhere.

begin;

insert into platform.tenant (id, slug, name)
values ('00000000-0000-0000-0000-000000000001', 'demo', 'Demo Logistics')
on conflict (id) do nothing;

-- Upgrade a database seeded before the account was renamed from customer.
update platform.app_user
   set username = 'customer'
 where id = 'aaaaaaaa-0000-4000-8000-000000000005'
   and username = 'customer1';

insert into platform.app_user
  (id, tenant_id, username, email, password_hash, customer_id, customer_status)
values
  ('aaaaaaaa-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'admin', 'admin@logistics.example',
   'scrypt$16384$8$1$4gaOzIJ4Kqgw82dxZhPxjA==$KiTNqaK+FBD5jdKFDAZFwW8wIwfb1E8NepWSjQR+esdnxvMMON1iQXo1YZPQbyClkSz87qgTM2tK+P62kpc1gg==',
   null, 'none'),
  ('aaaaaaaa-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'staff', 'staff@logistics.example',
   'scrypt$16384$8$1$RhsfdLWbdfzuL7F89KPQMw==$7TgNrTtBMDXBqxYrTI3E6PerFgwZoCABiltOI33VHauGho6NyxapUc9GEB9GEckltQ6G1jy7ojZ0PPTMj9crxw==',
   null, 'none'),
  ('aaaaaaaa-0000-4000-8000-000000000003',
   '00000000-0000-0000-0000-000000000001', 'warehouse', 'warehouse@logistics.example',
   'scrypt$16384$8$1$YHkI9y8F0dHr97EgjmgT+w==$++cBYM27dBCMI012RHuTbJXwcofFKKDZrBOOjwxEvSj83dp9pU+eO7RHAyRXS/5mLyhTkubB+t/MIVmad4wTmw==',
   null, 'none'),
  ('aaaaaaaa-0000-4000-8000-000000000004',
   '00000000-0000-0000-0000-000000000001', 'finance', 'finance@logistics.example',
   'scrypt$16384$8$1$jHRQTXmk9C20kgPs+WJI0A==$fDOhcDpNtq/KEeOGSvpm5sFhhy8M6z9YwcdtDRp64jbr3XgcQUO15F8WfWBuhj8xmoEHAMKjF+G/DYaTYdduSg==',
   null, 'none'),
  ('aaaaaaaa-0000-4000-8000-000000000005',
   '00000000-0000-0000-0000-000000000001', 'customer', 'customer@logistics.example',
   'scrypt$16384$8$1$H1eIRyiSDf990MmDj0cKBg==$QQm4MsLiFcnZfKUXFkkQoh8FHTJCnHD7wlFOyg41FTGxBW1AtzVDPUjhLNZZVb14Ed5zLGAJiFJ9g8wk+6oHSQ==',
   'cccccccc-0000-4000-8000-000000000001', 'active'),
  ('aaaaaaaa-0000-4000-8000-000000000006',
   '00000000-0000-0000-0000-000000000001', 'driver', 'driver@logistics.example',
   'scrypt$16384$8$1$/c/x6ry6H3CgXmAh8/icdw==$wEjdLaLQOzKPCdMYABW6DwSErhTgM3gyRQ6Fo/lItY0SWY8wfcxo1T10+GyTMIS+NOQzDgtURBdIyQLsWta9CA==',
   null, 'none')
on conflict (id) do nothing;

insert into platform.user_role (user_id, role)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'staff'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'warehouse'),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'finance'),
  ('aaaaaaaa-0000-4000-8000-000000000005', 'customer'),
  ('aaaaaaaa-0000-4000-8000-000000000006', 'driver')
on conflict do nothing;
-- The demo customer owns its team and can manage sub-users.
update platform.app_user
   set customer_admin = true
 where id = 'aaaaaaaa-0000-4000-8000-000000000005'
   and customer_id is not null;

insert into mdm.customer
  (id, tenant_id, code, name, contact_name, contact_phone, email, city)
values
  ('cccccccc-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'CUS-000001', 'Aurora Retail',
   'Alice Chen', '+86-21-5555-0101', 'alice@aurora.example', 'Shanghai'),
  ('cccccccc-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'CUS-000002', 'Northwind Foods',
   'Bob Li', '+86-10-5555-0202', 'bob@northwind.example', 'Beijing')
on conflict (id) do nothing;

insert into mdm.warehouse (id, tenant_id, code, name, city, address)
values
  ('dddddddd-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'WH-000001', 'Shanghai Main DC',
   'Shanghai', 'Pudong Logistics Park 1'),
  ('dddddddd-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'WH-000002', 'Beijing North DC',
   'Beijing', 'Shunyi Logistics Park 8')
on conflict (id) do nothing;

insert into mdm.carrier (id, tenant_id, code, name, service_level)
values
  ('eeeeeeee-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'CAR-000001', 'SF Express', 'EXPRESS'),
  ('eeeeeeee-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'CAR-000002', 'JD Logistics', 'STANDARD')
on conflict (id) do nothing;

insert into mdm.item
  (id, tenant_id, sku, name, unit, weight_kg, volume_m3, batch_tracked, expiry_tracked)
values
  ('ffffffff-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'SKU-1001', 'Wireless Mouse', 'PCS', 0.12, 0.001, false, false),
  ('ffffffff-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'SKU-1002', 'Mechanical Keyboard', 'PCS', 0.9, 0.004, false, false),
  ('ffffffff-0000-4000-8000-000000000003',
   '00000000-0000-0000-0000-000000000001', 'SKU-2001', 'Organic Milk 1L', 'CASE', 12.0, 0.02, true, true),
  ('ffffffff-0000-4000-8000-000000000004',
   '00000000-0000-0000-0000-000000000001', 'SKU-2002', 'Dark Chocolate 100g', 'CASE', 6.5, 0.015, true, true),
  ('ffffffff-0000-4000-8000-000000000005',
   '00000000-0000-0000-0000-000000000001', 'SKU-3001', 'USB-C Cable 2m', 'PCS', 0.08, 0.0005, false, false)
on conflict (id) do nothing;

insert into mdm.carrier_rate
  (id, tenant_id, carrier_id, origin_city, destination_city, service_level, transit_days, amount, currency)
values
  ('bbbbbbbb-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-4000-8000-000000000001',
   'Shanghai', 'Beijing', 'EXPRESS', 2, 8000, 'CNY'),
  ('bbbbbbbb-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002',
   'Shanghai', 'Beijing', 'STANDARD', 4, 5500, 'CNY'),
  ('bbbbbbbb-0000-4000-8000-000000000003',
   '00000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-4000-8000-000000000001',
   'Shanghai', 'Shanghai', 'EXPRESS', 1, 3000, 'CNY'),
  ('bbbbbbbb-0000-4000-8000-000000000004',
   '00000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002',
   'Shanghai', 'Shanghai', 'STANDARD', 1, 2000, 'CNY'),
  ('bbbbbbbb-0000-4000-8000-000000000005',
   '00000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-4000-8000-000000000001',
   'Beijing', 'Shanghai', 'EXPRESS', 2, 8500, 'CNY')
on conflict (id) do nothing;

insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
values
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000001', 'ffffffff-0000-4000-8000-000000000001', '', 500),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000001', 'ffffffff-0000-4000-8000-000000000002', '', 120),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000001', 'ffffffff-0000-4000-8000-000000000003', 'B2026-01', 80),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000001', 'ffffffff-0000-4000-8000-000000000004', 'B2026-02', 60),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000001', 'ffffffff-0000-4000-8000-000000000005', '', 1000),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000000001',
   'dddddddd-0000-4000-8000-000000000002', 'ffffffff-0000-4000-8000-000000000001', '', 200)
on conflict (tenant_id, warehouse_id, item_id, batch) do nothing;

-- Stable demo orders for the console and the browser E2E suite. Orders are
-- skipped when the reference already exists (older local databases may hold
-- the same references with different ids); dependent rows are inserted only
-- when the fixed-id order was created by this seed.
insert into orders.sales_order
  (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date,
   remark, waybill_no, priority)
values
  ('11111111-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'ORD-2026-000001',
   'cccccccc-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000001',
   'CREATED', current_date + 3, 'Demo order waiting for allocation', null, 20),
  ('11111111-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000001', 'ORD-2026-000002',
   'cccccccc-0000-4000-8000-000000000002', 'dddddddd-0000-4000-8000-000000000002',
   'ALLOCATED', current_date + 2, 'Demo order ready to ship', null, 50),
  ('11111111-0000-4000-8000-000000000003',
   '00000000-0000-0000-0000-000000000001', 'ORD-2026-000003',
   'cccccccc-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-000000000001',
   'DELIVERED', current_date - 2, 'Demo delivered order', 'WB-2026-000001', 0)
on conflict do nothing;

insert into orders.sales_order_line (id, order_id, item_id, item_name, quantity, batch)
select '22222222-0000-4000-8000-000000000001',
       '11111111-0000-4000-8000-000000000001',
       'ffffffff-0000-4000-8000-000000000001', 'Wireless Mouse', 10, null
 where exists (
   select 1 from orders.sales_order
    where id = '11111111-0000-4000-8000-000000000001'
 )
on conflict (id) do nothing;

insert into orders.sales_order_line (id, order_id, item_id, item_name, quantity, batch)
select '22222222-0000-4000-8000-000000000002',
       '11111111-0000-4000-8000-000000000002',
       'ffffffff-0000-4000-8000-000000000002', 'Mechanical Keyboard', 5, null
 where exists (
   select 1 from orders.sales_order
    where id = '11111111-0000-4000-8000-000000000002'
 )
on conflict (id) do nothing;

insert into orders.sales_order_line (id, order_id, item_id, item_name, quantity, batch)
select '22222222-0000-4000-8000-000000000003',
       '11111111-0000-4000-8000-000000000003',
       'ffffffff-0000-4000-8000-000000000005', 'USB-C Cable 2m', 20, null
 where exists (
   select 1 from orders.sales_order
    where id = '11111111-0000-4000-8000-000000000003'
 )
on conflict (id) do nothing;

insert into transport.waybill
  (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
   status, origin_city, destination_city, estimated_delivery,
   selection_strategy, selection_reason)
select '33333333-0000-4000-8000-000000000001',
       '00000000-0000-0000-0000-000000000001', 'WB-2026-000001',
       '11111111-0000-4000-8000-000000000003',
       'cccccccc-0000-4000-8000-000000000001',
       'eeeeeeee-0000-4000-8000-000000000001', 'SF Express',
       'DELIVERED', 'Shanghai', 'Beijing', current_date - 2,
       'CALLER', 'demo seed'
 where exists (
   select 1 from orders.sales_order
    where id = '11111111-0000-4000-8000-000000000003'
 )
on conflict do nothing;

-- Give the demo driver one assigned waybill so the driver PWA lists a task.
update transport.waybill
   set driver_user_id = 'aaaaaaaa-0000-4000-8000-000000000006'
 where tenant_id = '00000000-0000-0000-0000-000000000001'
   and waybill_no = 'WB-2026-000001'
   and driver_user_id is null;

commit;
