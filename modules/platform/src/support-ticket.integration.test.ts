import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { registerSupportTicketRoutes } from "./support-ticket-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import {
  authHeader as auth,
  cleanupPlatformTenants,
  createTestApp,
  createTestConfig,
  createTestContext,
  createTestPool,
  describeWithDb,
  issueTestToken,
  preparePlatformDatabase,
} from "./test-support.ts";

const PASSWORD = "Secret#2026";

interface TicketDetail {
  id: string;
  customerId: string;
  subject: string;
  status: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    id: string;
    ticketId: string;
    body: string;
    fromCustomer: boolean;
    senderUserId: string;
    createdAt: string;
  }>;
}

describeWithDb("support tickets", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA1 = randomUUID();
  const customerA2 = randomUUID();
  const customerB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "support",
  });

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let customerA1User: UserRow;
  let customerA2User: UserRow;
  let customerBUser: UserRow;
  let staffA: UserRow;
  let staffB: UserRow;
  let warehouseA: UserRow;
  let customerA1Token: string;
  let customerA2Token: string;
  let customerBToken: string;
  let staffAToken: string;
  let staffBToken: string;
  let warehouseAToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "support-a"],
      [tenantB, "support-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Support ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    customerA1User = await createUser(tenantA, "customer-a1", ["customer"]);
    customerA2User = await createUser(tenantA, "customer-a2", ["customer"]);
    customerBUser = await createUser(tenantB, "customer-b", ["customer"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    staffB = await createUser(tenantB, "staff-b", ["staff"]);
    warehouseA = await createUser(tenantA, "warehouse-a", ["warehouse"]);
    for (const [userId, customerId] of [
      [customerA1User.id, customerA1],
      [customerA2User.id, customerA2],
      [customerBUser.id, customerB],
    ] as const) {
      await pool.query(
        `update platform.app_user set customer_id = $1, customer_status = 'active' where id = $2`,
        [customerId, userId],
      );
    }
    customerA1Token = await issueTestToken(service, customerA1User);
    customerA2Token = await issueTestToken(service, customerA2User);
    customerBToken = await issueTestToken(service, customerBUser);
    staffAToken = await issueTestToken(service, staffA);
    staffBToken = await issueTestToken(service, staffB);
    warehouseAToken = await issueTestToken(service, warehouseA);

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerSupportTicketRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"customer" | "staff" | "warehouse">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  async function createTicket(token: string, subject: string, body: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/customer/support-tickets",
      headers: auth(token),
      payload: { subject, body },
    });
  }

  async function customerDetail(token: string, id: string) {
    return app.inject({
      method: "GET",
      url: `/api/v1/customer/support-tickets/${id}`,
      headers: auth(token),
    });
  }

  async function platformDetail(token: string, id: string) {
    return app.inject({
      method: "GET",
      url: `/api/v1/platform/support-tickets/${id}`,
      headers: auth(token),
    });
  }

  it("lets a customer create, list and reply to their own ticket", async () => {
    const created = await createTicket(customerA1Token, "  Late delivery  ", "  Where is it?  ");
    expect(created.statusCode).toBe(201);
    const ticket = created.json() as TicketDetail;
    expect(ticket).toMatchObject({
      customerId: customerA1,
      subject: "Late delivery",
      status: "OPEN",
      createdBy: customerA1User.id,
    });
    expect(ticket.messages).toHaveLength(1);
    expect(ticket.messages[0]).toMatchObject({
      ticketId: ticket.id,
      body: "Where is it?",
      fromCustomer: true,
      senderUserId: customerA1User.id,
    });

    await pool.query(
      `update platform.support_ticket_message
          set created_at = now() - interval '1 minute'
        where id = $1`,
      [ticket.messages[0]!.id],
    );
    const reply = await app.inject({
      method: "POST",
      url: `/api/v1/customer/support-tickets/${ticket.id}/messages`,
      headers: auth(customerA1Token),
      payload: { body: "  Still waiting  " },
    });
    expect(reply.statusCode).toBe(201);
    const replyBody = reply.json() as TicketDetail["messages"][number];
    expect(replyBody).toMatchObject({
      ticketId: ticket.id,
      body: "Still waiting",
      fromCustomer: true,
      senderUserId: customerA1User.id,
    });

    const detail = await customerDetail(customerA1Token, ticket.id);
    expect(detail.statusCode).toBe(200);
    const detailBody = detail.json() as TicketDetail;
    expect(detailBody.messages.map((message) => message.id)).toEqual([
      ticket.messages[0]!.id,
      replyBody.id,
    ]);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/support-tickets",
      headers: auth(customerA1Token),
    });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: ticket.id,
      customerId: customerA1,
      subject: "Late delivery",
      status: "OPEN",
    });
    expect(items[0]).toHaveProperty("updatedAt");
    expect(items[0]).toHaveProperty("createdAt");

    for (const [path, token] of [
      [`/api/v1/customer/support-tickets/${ticket.id}`, customerA2Token],
      [`/api/v1/customer/support-tickets/${ticket.id}`, customerBToken],
    ] as const) {
      expect(
        (await app.inject({ method: "GET", url: path, headers: auth(token) })).statusCode,
      ).toBe(404);
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/customer/support-tickets/${ticket.id}/messages`,
          headers: auth(customerA2Token),
          payload: { body: "other customer" },
        })
      ).statusCode,
    ).toBe(404);
    expect((await customerDetail(customerA1Token, randomUUID())).statusCode).toBe(404);

    for (const payload of [
      { subject: "", body: "x" },
      { subject: "x".repeat(201), body: "x" },
      { subject: "ok", body: "" },
      { subject: "ok", body: "x".repeat(4001) },
    ]) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/v1/customer/support-tickets",
            headers: auth(customerA1Token),
            payload,
          })
        ).statusCode,
      ).toBe(400);
    }
    for (const body of ["", "   ", "x".repeat(4001)]) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/customer/support-tickets/${ticket.id}/messages`,
            headers: auth(customerA1Token),
            payload: { body },
          })
        ).statusCode,
      ).toBe(400);
    }

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/customer/support-tickets",
          headers: auth(staffAToken),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/customer/support-tickets" })).statusCode,
    ).toBe(401);

    const audits = await pool.query(
      `select action from platform.audit_log
        where tenant_id = $1 and entity_id = $2 and action like 'support_ticket.%'
        order by created_at asc`,
      [tenantA, ticket.id],
    );
    expect(audits.rows.map((row) => row["action"])).toEqual(
      expect.arrayContaining(["support_ticket.create", "support_ticket.reply"]),
    );
    await pool.query(`delete from platform.support_ticket where id = $1`, [ticket.id]);
  });

  it("supports staff filtering, replies, status changes and closed-ticket conflicts", async () => {
    const first = (await createTicket(customerA1Token, "First ticket", "body one")).json() as TicketDetail;
    const second = (await createTicket(customerA2Token, "Second ticket", "body two")).json() as TicketDetail;
    const tenantBTicket = (
      await createTicket(customerBToken, "Tenant B ticket", "body b")
    ).json() as TicketDetail;
    await pool.query(
      `update platform.support_ticket
          set updated_at = case when id = $1 then now() - interval '1 hour' else now() end
        where id = any($2::uuid[])`,
      [first.id, [first.id, second.id]],
    );

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/support-tickets",
      headers: auth(staffAToken),
    });
    expect(list.statusCode).toBe(200);
    const listItems = (list.json() as { items: Array<{ id: string }> }).items;
    expect(listItems.map((item) => item.id)).toEqual([second.id, first.id]);

    const byCustomer = await app.inject({
      method: "GET",
      url: `/api/v1/platform/support-tickets?customerId=${customerA1}`,
      headers: auth(staffAToken),
    });
    expect(
      (byCustomer.json() as { items: Array<{ id: string }> }).items.map((item) => item.id),
    ).toEqual([first.id]);

    const byStatus = await app.inject({
      method: "GET",
      url: "/api/v1/platform/support-tickets?status=OPEN",
      headers: auth(staffAToken),
    });
    expect((byStatus.json() as { items: unknown[] }).items).toHaveLength(2);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/platform/support-tickets?status=bogus",
          headers: auth(staffAToken),
        })
      ).statusCode,
    ).toBe(400);

    const detail = await platformDetail(staffAToken, first.id);
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as TicketDetail).messages).toHaveLength(1);
    expect((await platformDetail(staffBToken, first.id)).statusCode).toBe(404);
    expect((await platformDetail(staffAToken, tenantBTicket.id)).statusCode).toBe(404);
    const tenantBList = await app.inject({
      method: "GET",
      url: "/api/v1/platform/support-tickets",
      headers: auth(staffBToken),
    });
    expect(
      (tenantBList.json() as { items: Array<{ id: string }> }).items.map((item) => item.id),
    ).toEqual([tenantBTicket.id]);

    const staffReply = await app.inject({
      method: "POST",
      url: `/api/v1/platform/support-tickets/${first.id}/messages`,
      headers: auth(staffAToken),
      payload: { body: "We are checking" },
    });
    expect(staffReply.statusCode).toBe(201);
    expect(staffReply.json()).toMatchObject({
      ticketId: first.id,
      body: "We are checking",
      fromCustomer: false,
      senderUserId: staffA.id,
    });

    const resolved = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/support-tickets/${first.id}`,
      headers: auth(staffAToken),
      payload: { status: "RESOLVED" },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toMatchObject({ id: first.id, status: "RESOLVED" });

    const customerReply = await app.inject({
      method: "POST",
      url: `/api/v1/customer/support-tickets/${first.id}/messages`,
      headers: auth(customerA1Token),
      payload: { body: "Thanks, one more thing" },
    });
    expect(customerReply.statusCode).toBe(201);

    const closed = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/support-tickets/${first.id}`,
      headers: auth(staffAToken),
      payload: { status: "CLOSED" },
    });
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ status: "CLOSED" });

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/customer/support-tickets/${first.id}/messages`,
          headers: auth(customerA1Token),
          payload: { body: "after close" },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/platform/support-tickets/${first.id}/messages`,
          headers: auth(staffAToken),
          payload: { body: "after close" },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/v1/platform/support-tickets/${first.id}`,
          headers: auth(staffAToken),
          payload: { status: "NOPE" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/v1/platform/support-tickets/${tenantBTicket.id}`,
          headers: auth(staffAToken),
          payload: { status: "CLOSED" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/platform/support-tickets/${tenantBTicket.id}/messages`,
          headers: auth(staffAToken),
          payload: { body: "cross tenant" },
        })
      ).statusCode,
    ).toBe(404);

    for (const request of [
      { method: "GET", url: "/api/v1/platform/support-tickets" },
      { method: "POST", url: `/api/v1/platform/support-tickets/${first.id}/messages`, payload: { body: "x" } },
      { method: "PATCH", url: `/api/v1/platform/support-tickets/${first.id}`, payload: { status: "OPEN" } },
    ] as const) {
      expect((await app.inject(request)).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            ...request,
            headers: auth(customerA1Token),
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            ...request,
            headers: auth(warehouseAToken),
          })
        ).statusCode,
      ).toBe(403);
    }

    const audits = await pool.query(
      `select action from platform.audit_log
        where tenant_id = $1 and entity_id = $2
        order by created_at asc`,
      [tenantA, first.id],
    );
    expect(audits.rows.map((row) => row["action"])).toEqual(
      expect.arrayContaining([
        "support_ticket.create",
        "support_ticket.reply",
        "support_ticket.status",
      ]),
    );
  });
});
