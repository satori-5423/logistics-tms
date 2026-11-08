import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requirePermission } from "./http.ts";

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

export async function registerFileRoutes(app: FastifyInstance, ctx: ModuleContext): Promise<void> {
  await app.register(multipart, {
    limits: { fileSize: ctx.config.maxUploadBytes ?? DEFAULT_MAX_BYTES, files: 1 },
  });

  app.post("/api/v1/files", { preHandler: [requirePermission("files:write")] }, async (request, reply) => {
    const principal = principalOf(request);
    const file = await request.file();
    if (!file) throw new AppError("VALIDATION_FAILED", "multipart field 'file' is required");
    const data = await file.toBuffer();
    const query = request.query as { ownerEntity?: string; ownerId?: string };

    const saved = await ctx.ports.files.save({
      tenantId: principal.tenantId,
      filename: file.filename || "upload.bin",
      contentType: file.mimetype || "application/octet-stream",
      data,
      uploadedBy: principal.userId,
      ...(query.ownerEntity ? { ownerEntity: query.ownerEntity.slice(0, 100) } : {}),
      ...(query.ownerId ? { ownerId: query.ownerId.slice(0, 100) } : {}),
    });
    reply.code(201);
    return saved;
  });

  app.get("/api/v1/files/:id", { preHandler: [requirePermission("files:read")] }, async (request, reply) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const stored = await ctx.ports.files.get(principal.tenantId, params.id);
    if (!stored) throw new AppError("NOT_FOUND", "file not found");
    reply.header("content-type", stored.meta.contentType);
    reply.header("x-content-type-options", "nosniff");
    reply.header(
      "content-disposition",
      `inline; filename="${stored.meta.filename.replace(/["\r\n]/g, "")}"`,
    );
    return reply.send(Buffer.from(stored.data));
  });
}
