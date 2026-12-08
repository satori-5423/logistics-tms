/**
 * Development seed data. Idempotent: every entity uses a fixed UUID and uses
 * "on conflict do nothing", so re-running keeps the same demo dataset.
 *
 * Run with: npm run db:seed
 */
import pg from "pg";
import { hashPassword } from "../modules/platform/src/password.ts";
import { DEFAULT_TENANT_ID } from "../modules/platform/src/config.ts";

const { Pool } = pg;

const T = DEFAULT_TENANT_ID;

const USERS = [
  { id: "aaaaaaaa-0000-4000-8000-000000000001", username: "admin", password: "Admin#2026", roles: ["admin"] },
  { id: "aaaaaaaa-0000-4000-8000-000000000002", username: "staff", password: "Staff#2026", roles: ["staff"] },
  { id: "aaaaaaaa-0000-4000-8000-000000000003", username: "warehouse", password: "Warehouse#2026", roles: ["warehouse"] },
  { id: "aaaaaaaa-0000-4000-8000-000000000004", username: "finance", password: "Finance#2026", roles: ["finance"] },
  {
    id: "aaaaaaaa-0000-4000-8000-000000000005",
    username: "customer1",
    password: "Customer#2026",
    roles: ["customer"],
    customerId: "cccccccc-0000-4000-8000-000000000001",
    customerStatus: "active",
  },
];

const CUSTOMERS = [
  {
    id: "cccccccc-0000-4000-8000-000000000001",
    code: "CUS-000001",
    name: "Aurora Retail",
    contact: "Alice Chen",
    phone: "+86-21-5555-0101",
    email: "alice@aurora.example",
    city: "Shanghai",
  },
  {
    id: "cccccccc-0000-4000-8000-000000000002",
    code: "CUS-000002",
    name: "Northwind Foods",
    contact: "Bob Li",
    phone: "+86-10-5555-0202",
    email: "bob@northwind.example",
    city: "Beijing",
  },
];

const WAREHOUSES = [
  { id: "dddddddd-0000-4000-8000-000000000001", code: "WH-000001", name: "Shanghai Main DC", city: "Shanghai", address: "Pudong Logistics Park 1" },
  { id: "dddddddd-0000-4000-8000-000000000002", code: "WH-000002", name: "Beijing North DC", city: "Beijing", address: "Shunyi Logistics Park 8" },
];

const CARRIERS = [
  { id: "eeeeeeee-0000-4000-8000-000000000001", code: "CAR-000001", name: "SF Express", serviceLevel: "EXPRESS" },
  { id: "eeeeeeee-0000-4000-8000-000000000002", code: "CAR-000002", name: "JD Logistics", serviceLevel: "STANDARD" },
];

const ITEMS = [
  { id: "ffffffff-0000-4000-8000-000000000001", sku: "SKU-1001", name: "Wireless Mouse", unit: "PCS", weight: 0.12, volume: 0.001, batch: false, expiry: false },
  { id: "ffffffff-0000-4000-8000-000000000002", sku: "SKU-1002", name: "Mechanical Keyboard", unit: "PCS", weight: 0.9, volume: 0.004, batch: false, expiry: false },
  { id: "ffffffff-0000-4000-8000-000000000003", sku: "SKU-2001", name: "Organic Milk 1L", unit: "CASE", weight: 12.0, volume: 0.02, batch: true, expiry: true },
  { id: "ffffffff-0000-4000-8000-000000000004", sku: "SKU-2002", name: "Dark Chocolate 100g", unit: "CASE", weight: 6.5, volume: 0.015, batch: true, expiry: true },
  { id: "ffffffff-0000-4000-8000-000000000005", sku: "SKU-3001", name: "USB-C Cable 2m", unit: "PCS", weight: 0.08, volume: 0.0005, batch: false, expiry: false },
];

const RATES = [
  { id: "bbbbbbbb-0000-4000-8000-000000000001", carrier: "eeeeeeee-0000-4000-8000-000000000001", origin: "Shanghai", destination: "Beijing", service: "EXPRESS", days: 2, amount: 8000 },
  { id: "bbbbbbbb-0000-4000-8000-000000000002", carrier: "eeeeeeee-0000-4000-8000-000000000002", origin: "Shanghai", destination: "Beijing", service: "STANDARD", days: 4, amount: 5500 },
  { id: "bbbbbbbb-0000-4000-8000-000000000003", carrier: "eeeeeeee-0000-4000-8000-000000000001", origin: "Shanghai", destination: "Shanghai", service: "EXPRESS", days: 1, amount: 3000 },
  { id: "bbbbbbbb-0000-4000-8000-000000000004", carrier: "eeeeeeee-0000-4000-8000-000000000002", origin: "Shanghai", destination: "Shanghai", service: "STANDARD", days: 1, amount: 2000 },
  { id: "bbbbbbbb-0000-4000-8000-000000000005", carrier: "eeeeeeee-0000-4000-8000-000000000001", origin: "Beijing", destination: "Shanghai", service: "EXPRESS", days: 2, amount: 8500 }
];

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics",
  max: 4,
});

async function main(): Promise<void> {
  console.log("seed target:", (process.env.DATABASE_URL ?? "(default)").replace(/:[^:@]+@/, ":***@"));
  const info = await pool.query("select current_database() as db, current_user as usr, current_schema() as sch");
  console.log("seed connected:", info.rows[0]);
  const table = await pool.query("select to_regclass('platform.tenant') as tenant_table");
  console.log("seed schema check:", table.rows[0]);

  await pool.query(
    `insert into platform.tenant (id, slug, name) values ($1, 'demo', 'Demo Logistics')
     on conflict (id) do nothing`,
    [T],
  );

  for (const user of USERS) {
    const hash = await hashPassword(user.password);
    await pool.query(
      `insert into platform.app_user (id, tenant_id, username, email, password_hash, customer_id, customer_status)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (id) do nothing`,
      [user.id, T, user.username, `${user.username}@logistics.example`, hash, user.customerId ?? null, user.customerStatus ?? "none"],
    );
    for (const role of user.roles) {
      await pool.query(`insert into platform.user_role (user_id, role) values ($1, $2) on conflict do nothing`, [user.id, role]);
    }
  }

  for (const customer of CUSTOMERS) {
    await pool.query(
      `insert into mdm.customer (id, tenant_id, code, name, contact_name, contact_phone, email, city)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing`,
      [customer.id, T, customer.code, customer.name, customer.contact, customer.phone, customer.email, customer.city],
    );
  }

  for (const warehouse of WAREHOUSES) {
    await pool.query(
      `insert into mdm.warehouse (id, tenant_id, code, name, city, address)
       values ($1, $2, $3, $4, $5, $6) on conflict (id) do nothing`,
      [warehouse.id, T, warehouse.code, warehouse.name, warehouse.city, warehouse.address],
    );
  }

  for (const carrier of CARRIERS) {
    await pool.query(
      `insert into mdm.carrier (id, tenant_id, code, name, service_level)
       values ($1, $2, $3, $4, $5) on conflict (id) do nothing`,
      [carrier.id, T, carrier.code, carrier.name, carrier.serviceLevel],
    );
  }

  for (const item of ITEMS) {
    await pool.query(
      `insert into mdm.item (id, tenant_id, sku, name, unit, weight_kg, volume_m3, batch_tracked, expiry_tracked)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (id) do nothing`,
      [item.id, T, item.sku, item.name, item.unit, item.weight, item.volume, item.batch, item.expiry],
    );
  }

  for (const rate of RATES) {
    await pool.query(
      `insert into mdm.carrier_rate
         (id, tenant_id, carrier_id, origin_city, destination_city, service_level, transit_days, amount, currency)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'CNY') on conflict (id) do nothing`,
      [rate.id, T, rate.carrier, rate.origin, rate.destination, rate.service, rate.days, rate.amount],
    );
  }

  const stock = [
    { warehouse: WAREHOUSES[0]!.id, item: ITEMS[0]!.id, qty: 500, batch: "" },
    { warehouse: WAREHOUSES[0]!.id, item: ITEMS[1]!.id, qty: 120, batch: "" },
    { warehouse: WAREHOUSES[0]!.id, item: ITEMS[2]!.id, qty: 80, batch: "B2026-01" },
    { warehouse: WAREHOUSES[0]!.id, item: ITEMS[3]!.id, qty: 60, batch: "B2026-02" },
    { warehouse: WAREHOUSES[0]!.id, item: ITEMS[4]!.id, qty: 1000, batch: "" },
    { warehouse: WAREHOUSES[1]!.id, item: ITEMS[0]!.id, qty: 200, batch: "" },
  ];
  for (const row of stock) {
    await pool.query(
      `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
       values (gen_random_uuid(), $1, $2, $3, $4, $5)
       on conflict (tenant_id, warehouse_id, item_id, batch) do nothing`,
      [T, row.warehouse, row.item, row.batch, row.qty],
    );
  }

  console.log("seed complete");
  console.log("  admin     admin / Admin#2026");
  console.log("  staff     staff / Staff#2026");
  console.log("  warehouse warehouse / Warehouse#2026");
  console.log("  finance   finance / Finance#2026");
  console.log("  customer  customer1 / Customer#2026");
}

main()
  .then(() => pool.end())
  .catch(async (error) => {
    console.error(error);
    await pool.end();
    process.exit(1);
  });
