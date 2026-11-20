import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth, requireCustomer } from "./http.ts";
import { createApiKey, listApiKeys, revokeApiKey, rotateApiKey } from "./api-key-store.ts";

const CustomerApiKeyInput = z.object({
  name: z.string().trim().min(1).max(100),
});

const CustomerApiKeyParams = z.object({ id: z.string().uuid() });

/** Self-service API keys for the customer bound to the caller. */
export function registerCustomerApiKeyRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/customer/api-keys",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const items = await listApiKeys(ctx.db, principal.tenantId, customerId);
      return { items };
    },
  );

  app.post(
    "/api/v1/customer/api-keys",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CustomerApiKeyInput, request.body);
      const created = await createApiKey(ctx.db, {
        tenantId: principal.tenantId,
        customerId,
        name: input.name,
        roles: ["customer"],
      });
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "api_key.create",
        entity: "api_key",
        entityId: created.item.id,
        data: {
          name: input.name,
          prefix: created.item.prefix,
          roles: created.item.roles,
          customerId,
        },
      });
      reply.code(201);
      return { ...created.item, token: created.token };
    },
  );

  app.post(
    "/api/v1/customer/api-keys/:id/rotate",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const params = CustomerApiKeyParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid api key id", params.error.issues);
      }

      const rotated = await rotateApiKey(
        ctx.db,
        principal.tenantId,
        params.data.id,
        customerId,
      );
      if (!rotated) throw new AppError("NOT_FOUND", "api key not found");

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "api_key.rotate",
        entity: "api_key",
        entityId: rotated.created.item.id,
        data: {
          customerId,
          oldId: rotated.revoked.id,
          newId: rotated.created.item.id,
          oldPrefix: rotated.revoked.prefix,
          newPrefix: rotated.created.item.prefix,
        },
      });
      return { ...rotated.created.item, token: rotated.created.token };
    },
  );

  app.delete(
    "/api/v1/customer/api-keys/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const customerId = requireCustomer(request);
      const params = CustomerApiKeyParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid api key id", params.error.issues);
      }
      const revoked = await revokeApiKey(ctx.db, principal.tenantId, params.data.id, customerId);
      if (!revoked) throw new AppError("NOT_FOUND", "api key not found");
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "api_key.revoke",
        entity: "api_key",
        entityId: params.data.id,
        data: { customerId },
      });
      return { ok: true };
    },
  );
}
