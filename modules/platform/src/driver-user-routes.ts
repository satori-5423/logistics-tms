import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { principalOf, requirePermission } from "./http.ts";

interface DriverUserRow {
  id: string;
  username: string;
  email: string;
}

/** Active users with the driver role, used by dispatch to assign a waybill driver. */
export function registerDriverUserRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/driver-users",
    { preHandler: [requirePermission("transport:write")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<DriverUserRow>(
        `select u.id, u.username, u.email
           from platform.app_user u
          where u.tenant_id = $1
            and u.active = true
            and exists (
              select 1
                from platform.user_role r
               where r.user_id = u.id and r.role = 'driver'
            )
          order by u.username asc, u.id asc`,
        [principal.tenantId],
      );
      return {
        items: rows.map((row) => ({
          id: String(row.id),
          username: String(row.username),
          email: String(row.email),
        })),
      };
    },
  );
}
