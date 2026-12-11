import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, mdmMigrationsDir } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, seedCustomer } = env;

describe.skipIf(!env.databaseReady)("mdm customer version routes", () => {
  let app: FastifyInstance;
  beforeEach(async () => { ({ app } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  it("backfills version 1 for existing customers", async () => {
    const customerId = await seedCustomer({
      code: "CUS-LEGACY",
      name: "Legacy",
      contactName: "Alice",
      contactPhone: "123",
      email: "legacy@example.com",
    });
    const sql = readFileSync(join(mdmMigrationsDir, "0018_customer_version.sql"), "utf8");
    await pool.query(sql);
    const versions = await pool.query(
      `select version, code, name, contact_name, contact_phone, email, city,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version
        where tenant_id = $1 and customer_id = $2`,
      [tenantId, customerId],
    );
    expect(versions.rows).toEqual([
      {
        version: 1,
        code: "CUS-LEGACY",
        name: "Legacy",
        contact_name: "Alice",
        contact_phone: "123",
        email: "legacy@example.com",
        city: "Shanghai",
        effective_from: "1970-01-01",
        effective_to: null,
      },
    ]);
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}?asOf=1970-01-01`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: customerId, name: "Legacy", code: "CUS-LEGACY" });
  });

  it("creates an initial version that can be queried by asOf", async () => {
    env.setNow("2026-06-01T10:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/customers",
      payload: {
        code: "CUS-V1",
        name: "Customer v1",
        contactName: "Alice",
        contactPhone: "123",
        email: "a@example.com",
        city: "Shanghai",
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;

    const asOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-01`,
    });
    expect(asOf.statusCode).toBe(200);
    expect(asOf.json()).toMatchObject({
      id,
      code: "CUS-V1",
      name: "Customer v1",
      contactName: "Alice",
      contactPhone: "123",
      email: "a@example.com",
      city: "Shanghai",
    });
    const before = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-05-31`,
    });
    expect(before.statusCode).toBe(404);
    const current = await app.inject({ method: "GET", url: `/api/v1/mdm/customers/${id}` });
    expect(current.statusCode).toBe(200);
    expect(current.json()).toMatchObject({ id, name: "Customer v1" });

    const versions = await pool.query(
      `select version, effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version where customer_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, effective_from: "2026-06-01", effective_to: null },
    ]);
  });

  it("maintains history across updates, same-day updates and effective_to boundaries", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/customers",
      payload: { code: "CUS-H", name: "Day 1", city: "City 1" },
    });
    const id = created.json().id as string;

    env.setNow("2026-06-01T15:00:00Z");
    const sameDay = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "Day 1 PM" },
    });
    expect(sameDay.statusCode).toBe(200);
    let versions = await pool.query(
      `select version, name, effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version where customer_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, name: "Day 1 PM", effective_from: "2026-06-01", effective_to: null },
    ]);

    env.setNow("2026-06-10T09:00:00Z");
    const later = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "Day 10", city: "City 10" },
    });
    expect(later.statusCode).toBe(200);
    versions = await pool.query(
      `select version, name, city, effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version where customer_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, name: "Day 1 PM", city: "City 1", effective_from: "2026-06-01", effective_to: "2026-06-10" },
      { version: 2, name: "Day 10", city: "City 10", effective_from: "2026-06-10", effective_to: null },
    ]);

    const dayBefore = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-09`,
    });
    expect(dayBefore.json()).toMatchObject({ name: "Day 1 PM", city: "City 1" });
    const boundary = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-10`,
    });
    expect(boundary.json()).toMatchObject({ name: "Day 10", city: "City 10" });
    const start = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-01`,
    });
    expect(start.json()).toMatchObject({ name: "Day 1 PM" });

    env.setNow("2026-06-10T12:00:00Z");
    await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "Day 10 PM" },
    });
    versions = await pool.query(
      `select version, name, effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version where customer_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, name: "Day 1 PM", effective_from: "2026-06-01", effective_to: "2026-06-10" },
      { version: 2, name: "Day 10 PM", effective_from: "2026-06-10", effective_to: null },
    ]);

    env.setNow("2026-06-11T09:00:00Z");
    const noop = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "Day 10 PM" },
    });
    expect(noop.statusCode).toBe(200);
    versions = await pool.query(
      `select count(*)::int as total from mdm.customer_version where customer_id = $1`,
      [id],
    );
    expect(versions.rows[0]["total"]).toBe(2);

    const current = await app.inject({ method: "GET", url: `/api/v1/mdm/customers/${id}` });
    expect(current.json()).toMatchObject({ name: "Day 10 PM", city: "City 10" });
  });

  it("overwrites the current version when the business date does not advance", async () => {
    env.setNow("2026-06-20T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/customers",
      payload: { code: "CUS-BACK", name: "Scheduled" },
    });
    const id = created.json().id as string;
    env.setNow("2026-06-05T09:00:00Z");
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "Backdated" },
    });
    expect(updated.statusCode).toBe(200);
    const versions = await pool.query(
      `select version, name, effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.customer_version where customer_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, name: "Backdated", effective_from: "2026-06-20", effective_to: null },
    ]);
  });

  it("applies customer change requests through versioning", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/customers",
      payload: { code: "CUS-CR", name: "Original" },
    });
    const id = created.json().id as string;
    env.setNow("2026-06-05T09:00:00Z");
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "customer", entityId: id, changes: { name: "Approved" } },
    });
    expect(proposed.statusCode).toBe(201);
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${proposed.json().id}/approve`,
      headers: { "x-test-permissions": "platform:admin", "x-test-user-id": randomUUID() },
    });
    expect(approved.statusCode).toBe(200);
    const old = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-04`,
    });
    expect(old.json()).toMatchObject({ name: "Original" });
    const next = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-06-05`,
    });
    expect(next.json()).toMatchObject({ name: "Approved" });
  });

  it("validates asOf and isolates tenants", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/customers",
      payload: { code: "CUS-VAL", name: "Valid" },
    });
    const id = created.json().id as string;
    const badDay = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-13-01`,
    });
    expect(badDay.statusCode).toBe(400);
    const badFormat = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${id}?asOf=2026-6-1`,
    });
    expect(badFormat.statusCode).toBe(400);
    const unknown = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${randomUUID()}?asOf=2026-06-01`,
    });
    expect(unknown.statusCode).toBe(404);

    const otherCustomer = await seedCustomer({
      tenant: otherTenantId,
      code: "CUS-OTHER",
      name: "Other",
    });
    await pool.query(
      `insert into mdm.customer_version
         (id, tenant_id, customer_id, version, code, name, effective_from)
       values ($1, $2, $3, 1, 'CUS-OTHER', 'Other', '2026-06-01')`,
      [randomUUID(), otherTenantId, otherCustomer],
    );
    const crossAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${otherCustomer}?asOf=2026-06-01`,
    });
    expect(crossAsOf.statusCode).toBe(404);
    const crossCurrent = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${otherCustomer}`,
    });
    expect(crossCurrent.statusCode).toBe(404);
  });
});
