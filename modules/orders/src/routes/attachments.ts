import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requirePermission } from "@logistics/module-platform";
import { isUniqueViolation, iso, type RouteRuntime } from "./shared.ts";

const AttachmentKindSchema = z.enum(["CONTRACT", "PACKING_LIST", "OTHER"]);
type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

const CreateOrderAttachmentBody = z.object({
  fileId: z.string().uuid(),
  kind: AttachmentKindSchema.optional(),
});

interface OrderAttachmentRow {
  id: string;
  tenant_id: string;
  order_id: string;
  file_id: string;
  kind: AttachmentKind;
  created_at: Date | string;
}

function mapOrderAttachment(row: OrderAttachmentRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    fileId: row.file_id,
    kind: row.kind,
    createdAt: iso(row.created_at),
  };
}

export function registerOrderAttachmentRoutes(app: FastifyInstance, runtime: RouteRuntime): void {
  const { ctx, db } = runtime;

  async function ensureOrderExists(tenantId: string, orderId: string): Promise<void> {
    if (!z.string().uuid().safeParse(orderId).success) throw new AppError("NOT_FOUND", "order not found");
    const { rows } = await db.query<{ id: string }>(
      `select id from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantId, orderId],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", "order not found");
  }

  async function auditAttachment(
    principal: Principal,
    action: string,
    attachmentId: string,
    data: unknown,
  ): Promise<void> {
    await ctx.ports.audit.record({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action,
      entity: "order_attachment",
      entityId: attachmentId,
      data,
    });
  }

  app.get(
    "/api/v1/orders/:id/attachments",
    { preHandler: [requirePermission("orders:read")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      await ensureOrderExists(principal.tenantId, params.id);
      const { rows } = await db.query<OrderAttachmentRow>(
        `select * from orders.order_attachment
          where tenant_id = $1 and order_id = $2
          order by created_at desc`,
        [principal.tenantId, params.id],
      );
      return { items: rows.map(mapOrderAttachment) };
    },
  );

  app.post(
    "/api/v1/orders/:id/attachments",
    { preHandler: [requirePermission("orders:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const body = parseBody(CreateOrderAttachmentBody, request.body);
      await ensureOrderExists(principal.tenantId, params.id);

      const file = await ctx.ports.files.get(principal.tenantId, body.fileId);
      if (!file) throw new AppError("NOT_FOUND", "file not found");

      try {
        const { rows } = await db.query<OrderAttachmentRow>(
          `insert into orders.order_attachment (id, tenant_id, order_id, file_id, kind)
           values ($1, $2, $3, $4, $5)
           returning *`,
          [randomUUID(), principal.tenantId, params.id, body.fileId, body.kind ?? "OTHER"],
        );
        const attachment = rows[0]!;
        await auditAttachment(principal, "order_attachment.create", attachment.id, {
          orderId: attachment.order_id,
          fileId: attachment.file_id,
          kind: attachment.kind,
        });
        reply.code(201);
        return mapOrderAttachment(attachment);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "file is already attached to this order");
        throw error;
      }
    },
  );

  app.delete(
    "/api/v1/orders/:id/attachments/:attachmentId",
    { preHandler: [requirePermission("orders:write")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string; attachmentId: string };
      await ensureOrderExists(principal.tenantId, params.id);
      if (!z.string().uuid().safeParse(params.attachmentId).success) {
        throw new AppError("NOT_FOUND", "attachment not found");
      }

      const { rows } = await db.query<OrderAttachmentRow>(
        `delete from orders.order_attachment
          where tenant_id = $1 and order_id = $2 and id = $3
          returning *`,
        [principal.tenantId, params.id, params.attachmentId],
      );
      const deleted = rows[0];
      if (!deleted) throw new AppError("NOT_FOUND", "attachment not found");
      await auditAttachment(principal, "order_attachment.delete", deleted.id, {
        orderId: deleted.order_id,
        fileId: deleted.file_id,
        kind: deleted.kind,
      });
      return { ok: true };
    },
  );
}
