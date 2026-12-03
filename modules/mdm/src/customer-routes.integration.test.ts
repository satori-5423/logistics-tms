import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MdmPort } from "@logistics/contracts";
import { mdmModule } from "./module.ts";
import { createMdmTestEnv, databaseUrl, insertMdmRow, mdmMigrationsDir, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId, seedCustomer, seedWarehouse, seedItem } = env;
const migrationsDir = mdmMigrationsDir;

describe.skipIf(!env.databaseReady)("mdm customer routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedCustomerContact(
    customerId: string,
    o: { name?: string; email?: string | null; phone?: string | null; title?: string | null; isPrimary?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "customer_contact", {
      id, tenant_id: tenantId, customer_id: customerId, name: o.name ?? "Wang Fang",
      email: o.email ?? null, phone: o.phone ?? null, title: o.title ?? null,
      is_primary: o.isPrimary ?? false,
    });
    return id;
  }

  async function customerContactFields(customerId: string) {
    const { rows } = await pool.query(
      `select contact_name, contact_phone from mdm.customer where id = $1`,
      [customerId],
    );
    return rows[0] as { contact_name: string | null; contact_phone: string | null };
  }

  it("creates a customer contact and records an audit entry", async () => {
    const customerId = await seedCustomer();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: {
        name: "Wang Fang",
        email: "wang@example.com",
        phone: "13800000000",
        title: "Buyer",
        isPrimary: true,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      customerId,
      name: "Wang Fang",
      email: "wang@example.com",
      phone: "13800000000",
      title: "Buyer",
      isPrimary: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer_contact.create",
      entity: "customer_contact",
      entityId: response.json().id,
    });
  });

  it("keeps only one primary contact per customer", async () => {
    const customerId = await seedCustomer();
    const first = await seedCustomerContact(customerId, { name: "First", isPrimary: true });
    await seedCustomerContact(customerId, { name: "Second" });

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Third", isPrimary: true },
    });
    expect(created.statusCode).toBe(201);
    const third = created.json().id as string;

    const afterCreate = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(afterCreate.statusCode).toBe(200);
    expect(afterCreate.json().items).toHaveLength(3);
    expect(afterCreate.json().items.filter((item: { isPrimary: boolean }) => item.isPrimary)).toEqual([
      expect.objectContaining({ id: third }),
    ]);

    const promoted = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${first}`,
      payload: { isPrimary: true },
    });
    expect(promoted.statusCode).toBe(200);

    const afterPatch = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(afterPatch.json().items.filter((item: { isPrimary: boolean }) => item.isPrimary)).toEqual([
      expect.objectContaining({ id: first }),
    ]);
  });

  it("updates and deletes a customer contact", async () => {
    const customerId = await seedCustomer();
    const contactId = await seedCustomerContact(customerId, {
      name: "Old",
      email: null,
      isPrimary: true,
    });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: { name: "New", email: "new@example.com", phone: null, isPrimary: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: contactId,
      name: "New",
      email: "new@example.com",
      phone: null,
      isPrimary: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.customer_contact where id = $1`,
      [contactId],
    );
    expect(stored.rows[0]["total"]).toBe(0);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "customer_contact.update",
      "customer_contact.delete",
    ]);
  });

  it("rejects invalid customer contact requests", async () => {
    const customerId = await seedCustomer();
    const contactId = await seedCustomerContact(customerId);

    const unknownCustomer = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${randomUUID()}/contacts`,
    });
    expect(unknownCustomer.statusCode).toBe(404);

    const badEmail = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Bad", email: "not-an-email" },
    });
    expect(badEmail.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownContact = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${randomUUID()}`,
      payload: { name: "Nope" },
    });
    expect(unknownContact.statusCode).toBe(404);

    const badContactId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/not-a-uuid`,
    });
    expect(badContactId.statusCode).toBe(400);
  });

  it("backfills a primary contact from customer fields on read", async () => {
    const customerId = await seedCustomer({
      contactName: "Alice Chen",
      contactPhone: "+86-21-5555-0101",
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({
      customerId,
      name: "Alice Chen",
      phone: "+86-21-5555-0101",
      isPrimary: true,
    });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.customer_contact
        where tenant_id = $1 and customer_id = $2 and is_primary`,
      [tenantId, customerId],
    );
    expect(stored.rows[0]["total"]).toBe(1);
  });

  it("backfills legacy customers through the data migration", async () => {
    const customerId = await seedCustomer({
      contactName: "Legacy Contact",
      contactPhone: "+86-21-0000-0000",
    });
    const before = await pool.query(
      `select count(*)::int as total from mdm.customer_contact where customer_id = $1`,
      [customerId],
    );
    expect(before.rows[0]["total"]).toBe(0);

    const sql = readFileSync(join(migrationsDir, "0011_customer_contact_backfill.sql"), "utf8");
    await pool.query(sql);

    const rows = await pool.query(
      `select name, phone, is_primary from mdm.customer_contact where customer_id = $1`,
      [customerId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      name: "Legacy Contact",
      phone: "+86-21-0000-0000",
      is_primary: true,
    });
  });

  it("syncs primary contact changes to customer contact fields", async () => {
    const customerId = await seedCustomer();

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Alice", phone: "111", isPrimary: true },
    });
    expect(created.statusCode).toBe(201);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Alice",
      contact_phone: "111",
    });

    const contactId = created.json().id as string;
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: { phone: "222" },
    });
    expect(updated.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Alice",
      contact_phone: "222",
    });

    const replacement = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Bob", phone: "333", isPrimary: true },
    });
    expect(replacement.statusCode).toBe(201);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Bob",
      contact_phone: "333",
    });

    const replacementId = replacement.json().id as string;
    const unset = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
      payload: { isPrimary: false },
    });
    expect(unset.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: null,
      contact_phone: null,
    });

    const promoteAgain = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
      payload: { isPrimary: true },
    });
    expect(promoteAgain.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Bob",
      contact_phone: "333",
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: null,
      contact_phone: null,
    });
  });

  it("reads, sets and clears a customer credit limit", async () => {
    const customerId = await seedCustomer();

    const initial = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ creditLimit: null, currency: "CNY" });

    const set = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 500000, currency: "USD" },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ creditLimit: 500000, currency: "USD" });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer.credit_limit.update",
      entity: "customer",
      entityId: customerId,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
    });
    expect(fetched.json()).toEqual({ creditLimit: 500000, currency: "USD" });

    const cleared = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ creditLimit: null, currency: "USD" });
  });

  it("rejects invalid credit limit requests", async () => {
    const customerId = await seedCustomer();

    const negative = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: -1 },
    });
    expect(negative.statusCode).toBe(400);

    const fractional = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 1.5 },
    });
    expect(fractional.statusCode).toBe(400);

    const badCurrency = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 100, currency: "usd" },
    });
    expect(badCurrency.statusCode).toBe(400);

    const missingLimit = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: {},
    });
    expect(missingLimit.statusCode).toBe(400);

    const unknown = randomUUID();
    const unknownGet = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${unknown}/credit-limit`,
    });
    expect(unknownGet.statusCode).toBe(404);

    const unknownPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${unknown}/credit-limit`,
      payload: { creditLimit: 100 },
    });
    expect(unknownPatch.statusCode).toBe(404);
  });

  it("isolates customer credit limits by tenant", async () => {
    const otherCustomer = await seedCustomer({ tenant: otherTenantId });

    const get = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${otherCustomer}/credit-limit`,
    });
    expect(get.statusCode).toBe(404);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${otherCustomer}/credit-limit`,
      payload: { creditLimit: 123 },
    });
    expect(patch.statusCode).toBe(404);
  });

  it("detects duplicate customers by normalized name, email and phone", async () => {
    const first = await seedCustomer({
      name: "Acme Ltd",
      email: "sales@acme.com",
      contactPhone: "+86-21-5555-0101",
    });
    const second = await seedCustomer({
      name: " acme ltd ",
      email: "SALES@ACME.COM",
      contactPhone: "862155550101",
    });
    await seedCustomer({ name: "Beta", email: null, contactPhone: null });
    const fourth = await seedCustomer({ name: "Acme Ltd", email: "other@acme.com" });
    const otherTenant = await seedCustomer({
      tenant: otherTenantId,
      name: "Acme Ltd",
      email: "sales@acme.com",
      contactPhone: "+86-21-5555-0101",
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/customers/duplicates",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(3);

    const nameGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "name",
    );
    const emailGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "email",
    );
    const phoneGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "phone",
    );
    expect(nameGroup).toMatchObject({ key: "acme ltd" });
    expect(nameGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
      fourth,
    ]);
    expect(emailGroup).toMatchObject({ key: "sales@acme.com" });
    expect(emailGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
    ]);
    expect(phoneGroup).toMatchObject({ key: "862155550101" });
    expect(phoneGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
    ]);

    const allIds = response
      .json()
      .items.flatMap((group: { customers: Array<{ id: string }> }) =>
        group.customers.map((customer) => customer.id),
      );
    expect(allIds).not.toContain(otherTenant);
  });

  it("ignores empty values when detecting duplicate customers", async () => {
    await seedCustomer({ name: "Alpha", email: "", contactPhone: "" });
    await seedCustomer({ name: "Beta", email: null, contactPhone: null });
    await seedCustomer({ name: "Gamma" });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/customers/duplicates",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([]);
  });

  it("exposes an active customer catalog within the tenant", async () => {
    const customerId = await seedCustomer();
    const activeWarehouse = await seedWarehouse();
    const inactiveWarehouse = await seedWarehouse();
    const activeItem = await seedItem();
    const inactiveItem = await seedItem();
    await seedWarehouse(otherTenantId);
    await seedItem(otherTenantId);
    await pool.query(`update mdm.warehouse set active = false where id = $1`, [inactiveWarehouse]);
    await pool.query(`update mdm.item set active = false where id = $1`, [inactiveItem]);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: {
        "x-test-roles": "customer",
        "x-test-customer-id": customerId,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().warehouses).toHaveLength(1);
    expect(response.json().warehouses[0]).toMatchObject({
      id: activeWarehouse,
      name: "Main",
      city: "Shanghai",
    });
    expect(Object.keys(response.json().warehouses[0]).sort()).toEqual([
      "city",
      "code",
      "id",
      "name",
    ]);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({ id: activeItem, name: "Box", unit: "PCS" });
    expect(Object.keys(response.json().items[0]).sort()).toEqual(["id", "name", "sku", "unit"]);
  });

  it("rejects non-customer roles and unbound customers from the catalog", async () => {
    const customerId = await seedCustomer();

    const admin = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-customer-id": customerId },
    });
    expect(admin.statusCode).toBe(403);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-roles": "staff", "x-test-customer-id": customerId },
    });
    expect(staff.statusCode).toBe(403);

    const unbound = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-roles": "customer" },
    });
    expect(unbound.statusCode).toBe(403);
  });

  it("exposes customer credit through the module port", async () => {
    const base = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: false,
      },
    };
    const port = mdmModule.createPorts?.(base, {})?.mdm as MdmPort | undefined;
    expect(port?.getCustomerCredit).toBeTypeOf("function");

    const customerId = await seedCustomer();
    expect(await port!.getCustomerCredit!(tenantId, customerId)).toBeNull();

    await pool.query(
      `update mdm.customer set credit_limit = 500000, credit_currency = 'USD' where id = $1`,
      [customerId],
    );
    expect(await port!.getCustomerCredit!(tenantId, customerId)).toEqual({
      limit: 500000,
      currency: "USD",
    });

    const otherCustomer = await seedCustomer({ tenant: otherTenantId });
    await pool.query(
      `update mdm.customer set credit_limit = 999, credit_currency = 'CNY' where id = $1`,
      [otherCustomer],
    );
    expect(await port!.getCustomerCredit!(tenantId, otherCustomer)).toBeNull();
  });
});
