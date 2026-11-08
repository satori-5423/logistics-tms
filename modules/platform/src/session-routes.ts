import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth } from "./http.ts";
import { createPlatformService } from "./service.ts";

const SessionParams = z.object({ id: z.string().uuid() });
const RevokeOtherSessionsInput = z.object({
  refreshToken: z.string().min(1).max(500).optional(),
});

/** Current-user session list and revocation. */
export function registerSessionRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = createPlatformService(ctx.db, ctx.config);

  app.get(
    "/api/v1/auth/sessions",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const items = await service.listSessions(principal.tenantId, principal.userId);
      return { items };
    },
  );

  app.delete(
    "/api/v1/auth/sessions/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const params = SessionParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid session id", params.error.issues);
      }
      const revoked = await service.revokeSession(
        principal.tenantId,
        principal.userId,
        params.data.id,
      );
      if (!revoked) throw new AppError("NOT_FOUND", "session not found");
      return { ok: true };
    },
  );

  app.delete(
    "/api/v1/auth/sessions",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const body =
        request.body === undefined || request.body === null
          ? {}
          : parseBody(RevokeOtherSessionsInput, request.body);
      const revoked = await service.revokeOtherSessions(
        principal.tenantId,
        principal.userId,
        body.refreshToken,
      );
      return { ok: true, revoked };
    },
  );
}
