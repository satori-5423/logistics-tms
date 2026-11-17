import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth, requireCustomer } from "./http.ts";
import { hashPassword } from "./password.ts";
import { withTransaction } from "./tx.ts";

const CustomerUserParams = z.object({ id: z.string().uuid() });

const CustomerUserInput = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, "username may only contain letters, digits, dot, dash and underscore"),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
  displayName: z.string().trim().max(120).optional(),
  customerAdmin: z.boolean().optional(),
});

const CustomerUserUpdate = z
  .object({
    customerAdmin: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");

interface CustomerUserRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  username: string;
  email: string;
  display_name: string | null;
  active: boolean;
  customer_admin: boolean;
  created_at: Date | string;
}

interface CustomerUserState {
  id: string;
  active: boolean;
  customer_admin: boolean;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCustomerUser(row: CustomerUserRow) {
  return {
    id: String(row.id),
    username: String(row.username),
    email: String(row.email),
    displayName: row.display_name == null ? null : String(row.display_name),
    active: Boolean(row.active),
    customerAdmin: Boolean(row.customer_admin),
    createdAt: iso(row.created_at),
  };
}

/** The caller must be an active customer user with admin rights for its customer. */
async function requireCustomerAdmin(
  ctx: ModuleContext,
  request: FastifyRequest,
): Promise<{ principal: Principal; customerId: string }> {
  const principal = principalOf(request);
  if (!principal.roles.includes("customer")) {
    throw new AppError("FORBIDDEN", "customer account required");
  }
  const customerId = requireCustomer(request);
  const { rowCount } = await ctx.db.query(
    `select 1
       from platform.app_user
      where tenant_id = $1
        and id = $2
        and customer_id = $3
        and customer_status = 'active'
        and active
        and customer_admin`,
    [principal.tenantId, principal.userId, customerId],
  );
  if (!rowCount) throw new AppError("FORBIDDEN", "customer admin required");
  return { principal, customerId };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

/** Customer-side team users. All routes are scoped to the caller's tenant and customer. */
export function registerCustomerUserRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/customer/users",
    { preHandler: [requireAuth()] },
    async (request) => {
      const { principal, customerId } = await requireCustomerAdmin(ctx, request);
      const { rows } = await ctx.db.query<CustomerUserRow>(
        `select id, tenant_id, customer_id, username, email, display_name,
                active, customer_admin, created_at
           from platform.app_user
          where tenant_id = $1 and customer_id = $2
          order by created_at asc, id asc`,
        [principal.tenantId, customerId],
      );
      return { items: rows.map(mapCustomerUser) };
    },
  );

  app.post(
    "/api/v1/customer/users",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const { principal, customerId } = await requireCustomerAdmin(ctx, request);
      const input = parseBody(CustomerUserInput, request.body);
      const id = randomUUID();
      const passwordHash = await hashPassword(input.password);
      const displayName = input.displayName?.trim() ? input.displayName.trim() : null;

      let user: CustomerUserRow;
      try {
        user = await withTransaction(ctx.db, async (client) => {
          const { rows } = await client.query<CustomerUserRow>(
            `insert into platform.app_user
               (id, tenant_id, username, email, password_hash, display_name,
                customer_id, customer_status, active, customer_admin)
             values ($1, $2, $3, $4, $5, $6, $7, 'active', true, $8)
             returning id, tenant_id, customer_id, username, email, display_name,
                       active, customer_admin, created_at`,
            [
              id,
              principal.tenantId,
              input.username,
              input.email,
              passwordHash,
              displayName,
              customerId,
              input.customerAdmin ?? false,
            ],
          );
          await client.query(
            `insert into platform.user_role (user_id, role) values ($1, 'customer')`,
            [id],
          );
          return rows[0]!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "username or email already exists");
        }
        throw error;
      }

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "customer_user.create",
        entity: "user",
        entityId: user.id,
        data: {
          username: user.username,
          email: user.email,
          customerId,
          customerAdmin: Boolean(user.customer_admin),
        },
      });
      reply.code(201);
      return mapCustomerUser(user);
    },
  );

  app.patch(
    "/api/v1/customer/users/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const { principal, customerId } = await requireCustomerAdmin(ctx, request);
      const params = CustomerUserParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid customer user id", params.error.issues);
      }
      const input = parseBody(CustomerUserUpdate, request.body);

      const user = await withTransaction(ctx.db, async (client) => {
        const { rows } = await client.query<CustomerUserState>(
          `select id, active, customer_admin
             from platform.app_user
            where tenant_id = $1 and customer_id = $2
            for update`,
          [principal.tenantId, customerId],
        );
        const existing = rows.find((row) => String(row.id) === params.data.id);
        if (!existing) throw new AppError("NOT_FOUND", "customer user not found");

        const nextActive = input.active ?? Boolean(existing.active);
        const nextAdmin = input.customerAdmin ?? Boolean(existing.customer_admin);
        const activeAdmins = rows.reduce((count, row) => {
          if (String(row.id) === params.data.id) {
            return count + (nextActive && nextAdmin ? 1 : 0);
          }
          return count + (row.active && row.customer_admin ? 1 : 0);
        }, 0);
        if (activeAdmins < 1) {
          throw new AppError("CONFLICT", "at least one active customer admin is required");
        }

        const { rows: updated } = await client.query<CustomerUserRow>(
          `update platform.app_user
              set active = $3, customer_admin = $4
            where tenant_id = $1 and id = $2
            returning id, tenant_id, customer_id, username, email, display_name,
                      active, customer_admin, created_at`,
          [principal.tenantId, params.data.id, nextActive, nextAdmin],
        );
        return updated[0]!;
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "customer_user.update",
        entity: "user",
        entityId: user.id,
        data: { fields: Object.keys(input), active: Boolean(user.active), customerAdmin: Boolean(user.customer_admin) },
      });
      return mapCustomerUser(user);
    },
  );

  app.delete(
    "/api/v1/customer/users/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const { principal, customerId } = await requireCustomerAdmin(ctx, request);
      const params = CustomerUserParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid customer user id", params.error.issues);
      }

      await withTransaction(ctx.db, async (client) => {
        const { rows } = await client.query<CustomerUserState>(
          `select id, active, customer_admin
             from platform.app_user
            where tenant_id = $1 and customer_id = $2
            for update`,
          [principal.tenantId, customerId],
        );
        const existing = rows.find((row) => String(row.id) === params.data.id);
        if (!existing) throw new AppError("NOT_FOUND", "customer user not found");
        if (String(existing.id) === principal.userId) {
          throw new AppError("CONFLICT", "cannot deactivate your own account");
        }

        const remainingAdmins = rows.filter(
          (row) =>
            String(row.id) !== params.data.id && row.active && row.customer_admin,
        ).length;
        if (existing.active && existing.customer_admin && remainingAdmins === 0) {
          throw new AppError("CONFLICT", "at least one active customer admin is required");
        }

        await client.query(
          `update platform.app_user
              set active = false
            where tenant_id = $1 and id = $2`,
          [principal.tenantId, params.data.id],
        );
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "customer_user.deactivate",
        entity: "user",
        entityId: params.data.id,
        data: { active: false },
      });
      return { ok: true };
    },
  );
}
