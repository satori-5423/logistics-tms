import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type {
  Customer,
  CustomerCredit,
  CustomerOutstanding,
  ModuleContext,
  Principal,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const now = "2026-12-09T00:00:00.000Z";

describeWithDb("customer credit limit on submit", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  const customer: Customer = {
    id: customerId,
    code: "CUS-1",
    name: "Aurora Retail",
    contactName: null,
    contactPhone: null,
    email: null,
    city: "Shanghai",
    createdAt: now,
  };
  const warehouse = {
    id: warehouseId,
    code: "WH-1",
    name: "Shanghai DC",
    city: "Shanghai",
    address: null,
    active: true,
    createdAt: now,
  };
  const item = {
    id: itemId,
    sku: "SKU-1",
    name: "Widget",
    unit: "PCS",
    weightKg: 1,
    volumeM3: 0.1,
    batchTracked: false,
    expiryTracked: false,
  };

  const customerPrincipal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId,
  };
  const staffPrincipal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  let pool: Pool;
  let app: FastifyInstance | undefined;
  let sequence = 0;
  let events: Array<{ name: string; payload: unknown }> = [];
  let audits: Array<Record<string, unknown>> = [];

  interface AppOptions {
    credit?: CustomerCredit | null;
    outstanding?: CustomerOutstanding[];
    includeCredit?: boolean;
    includeOutstanding?: boolean;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await pool.query(`delete from orders.sales_order where tenant_id = $1`, [tenantId]);
    sequence = 0;
    events = [];
    audits = [];
  });

  afterAll(async () => {
    await pool.end();
  });

  async function buildApp(as: Principal, options: AppOptions = {}): Promise<FastifyInstance> {
    const includeCredit = options.includeCredit ?? true;
    const includeOutstanding = options.includeOutstanding ?? true;
    const server = Fastify();
    server.decorateRequest("principal", null);
    server.addHook("onRequest", async (request) => {
      request.principal = as;
    });
    server.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({ error: { code: error.code, message: error.message } });
        return;
      }
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });

    const ctx = {
      db: pool,
      events: {
        publish: async (_db: unknown, event: { name: string; payload: unknown }) => {
          events.push(event);
        },
      },
      clock: { now: () => new Date(now) },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        mdm: {
          ...(includeCredit
            ? { getCustomerCredit: async () => options.credit ?? null }
            : {}),
          getCustomer: async () => customer,
          getWarehouse: async () => warehouse,
          getItem: async () => item,
          customerNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, customer.name])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, warehouse.name])),
        },
        ...(includeOutstanding
          ? { billing: { customerOutstanding: async () => options.outstanding ?? [] } }
          : {}),
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
        audit: {
          record: async (input: Record<string, unknown>) => {
            audits.push(input);
          },
        },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(server, ctx);
    await server.ready();
    app = server;
    return server;
  }

  async function createDraft(server: FastifyInstance): Promise<string> {
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/customer/orders/drafts",
      payload: { warehouseId, lines: [{ itemId, quantity: 1 }] },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  async function submit(server: FastifyInstance, orderId: string) {
    return server.inject({ method: "POST", url: `/api/v1/customer/orders/${orderId}/submit` });
  }

  it("submits normally when outstanding is below the limit", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: { limit: 1000, currency: "CNY" },
      outstanding: [{ currency: "CNY", amount: 500 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("CREATED");
    expect(events.map((event) => event.name)).toEqual(["order.created"]);
    expect(audits).toHaveLength(0);

    const revisions = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(revisions.statusCode).toBe(200);
    const revisionItems = (revisions.json() as { items: Array<{ snapshot: { status: string } }> }).items;
    expect(revisionItems).toHaveLength(1);
    expect(revisionItems[0]?.snapshot.status).toBe("CREATED");
  });

  it("holds submission for approval when outstanding equals the limit", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: { limit: 100, currency: "CNY" },
      outstanding: [{ currency: "CNY", amount: 100 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toEqual([
      {
        tenantId,
        actorUserId: customerPrincipal.userId,
        action: "order.submit",
        entity: "order",
        entityId: orderId,
        data: { reason: "credit_limit_exceeded", limit: 100, outstanding: 100, currency: "CNY" },
      },
    ]);
    await server.close();
    app = undefined;

    const staffServer = await buildApp(staffPrincipal);
    const approved = await staffServer.inject({ method: "POST", url: `/api/v1/orders/${orderId}/approve` });
    expect(approved.statusCode).toBe(200);
    expect((approved.json() as { status: string }).status).toBe("CREATED");
    expect(events.map((event) => event.name)).toEqual(["order.created"]);
  });

  it("holds submission when outstanding is above the limit", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: { limit: 100, currency: "CNY" },
      outstanding: [{ currency: "CNY", amount: 150 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
  });

  it("keeps approval when no credit limit is configured", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: null,
      outstanding: [{ currency: "CNY", amount: 500 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("keeps approval when the credit limit is non-positive", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: { limit: 0, currency: "CNY" },
      outstanding: [{ currency: "CNY", amount: 500 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("keeps approval when currencies do not match", async () => {
    const server = await buildApp(customerPrincipal, {
      credit: { limit: 100, currency: "CNY" },
      outstanding: [{ currency: "USD", amount: 500 }],
    });
    const orderId = await createDraft(server);

    const response = await submit(server, orderId);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("keeps approval when port implementations are missing", async () => {
    const withoutCredit = await buildApp(customerPrincipal, {
      includeCredit: false,
      outstanding: [{ currency: "CNY", amount: 500 }],
    });
    const firstOrderId = await createDraft(withoutCredit);
    const first = await submit(withoutCredit, firstOrderId);
    expect((first.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toHaveLength(0);
    await withoutCredit.close();
    app = undefined;
    events = [];
    audits = [];

    const withoutOutstanding = await buildApp(customerPrincipal, {
      credit: { limit: 100, currency: "CNY" },
      includeOutstanding: false,
    });
    const secondOrderId = await createDraft(withoutOutstanding);
    const second = await submit(withoutOutstanding, secondOrderId);
    expect((second.json() as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(events).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });
});
