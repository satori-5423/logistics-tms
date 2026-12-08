import type { FastifyInstance } from "fastify";
import type { Order } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requireAuth } from "@logistics/module-platform";
import { mapRevision, type RevisionRow } from "../revisions.ts";
import { iso, type RouteRuntime } from "./shared.ts";

export function registerOrderHistoryRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { db, loadVisibleOrder } = runtime;

  app.get("/api/v1/orders/:id/revisions", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const order = await loadVisibleOrder(principal, params.id);

    const { rows } = await db.query<RevisionRow>(
      `select id, order_id, revision, snapshot, actor_user_id, created_at
         from orders.order_revision
        where tenant_id = $1 and order_id = $2
        order by revision desc`,
      [principal.tenantId, order.id],
    );
    return { items: rows.map(mapRevision) };
  });

  app.get("/api/v1/orders/:id/revisions/:revision", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string; revision: string };
    const order = await loadVisibleOrder(principal, params.id);

    const revision = Number(params.revision);
    if (!Number.isInteger(revision) || revision < 1) throw new AppError("NOT_FOUND", "revision not found");
    const { rows } = await db.query<RevisionRow>(
      `select id, order_id, revision, snapshot, actor_user_id, created_at
         from orders.order_revision
        where tenant_id = $1 and order_id = $2 and revision = $3`,
      [principal.tenantId, order.id, revision],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "revision not found");
    return mapRevision(row);
  });

  app.get("/api/v1/orders/:id/timeline", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const order = await loadVisibleOrder(principal, params.id);

    const [{ rows: revisionRows }, { rows: countRows }] = await Promise.all([
      db.query<RevisionRow>(
        `select id, order_id, revision, snapshot, actor_user_id, created_at
           from orders.order_revision
          where tenant_id = $1 and order_id = $2
          order by revision asc`,
        [principal.tenantId, order.id],
      ),
      db.query<{ total: number }>(
        `select count(*)::int as total from orders.sales_order_line where order_id = $1`,
        [order.id],
      ),
    ]);

    const items = [
      {
        type: "CREATED",
        revision: null,
        createdAt: iso(order.created_at),
        actorUserId: null,
        status: "CREATED" as const,
        lineCount: Number(countRows[0]?.total ?? 0),
        waybillNo: null,
      },
      ...revisionRows.map((row) => {
        const snapshot = (row.snapshot ?? {}) as {
          status?: Order["status"];
          lineCount?: number;
          waybillNo?: string | null;
        };
        return {
          type: "REVISION" as const,
          revision: row.revision,
          createdAt: iso(row.created_at),
          actorUserId: row.actor_user_id,
          status: snapshot.status ?? ("CREATED" as const),
          lineCount: Number(snapshot.lineCount ?? 0),
          waybillNo: snapshot.waybillNo ?? null,
        };
      }),
    ];

    return { items };
  });
}
