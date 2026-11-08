import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { Permission, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type { z } from "zod";

export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError("UNAUTHORIZED", "authentication required");
  return request.principal;
}

export function tenantOf(request: FastifyRequest): string {
  return principalOf(request).tenantId;
}

/** Truncated user agent for session/device display. */
export function userAgentOf(request: FastifyRequest): string | null {
  const value = request.headers["user-agent"];
  return typeof value === "string" && value.trim() ? value.slice(0, 500) : null;
}

export function requireAuth(): preHandlerHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    principalOf(request);
  };
}

export function requirePermission(permission: Permission): preHandlerHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const principal = principalOf(request);
    if (!principal.permissions.includes(permission)) {
      throw new AppError("FORBIDDEN", `missing permission: ${permission}`);
    }
  };
}

export function requireCustomer(request: FastifyRequest): string {
  const principal = principalOf(request);
  if (!principal.customerId) {
    throw new AppError("FORBIDDEN", "customer account is not bound to a customer record yet");
  }
  return principal.customerId;
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid request body", result.error.issues);
  }
  return result.data;
}

export function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid query parameters", result.error.issues);
  }
  return result.data;
}
