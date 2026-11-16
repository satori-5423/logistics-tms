import type { FastifyInstance, FastifyReply } from "fastify";
import multipart from "@fastify/multipart";
import { z } from "zod";
import type { ModuleContext, StoredFile } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requirePermission } from "./http.ts";
import { DEFAULT_SIGNED_URL_TTL_SECONDS, signFileToken, verifyFileToken } from "./file-signature.ts";

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

function sendFile(reply: FastifyReply, stored: StoredFile) {
  reply.header("content-type", stored.meta.contentType);
  reply.header("x-content-type-options", "nosniff");
  reply.header(
    "content-disposition",
    `inline; filename="${stored.meta.filename.replace(/["\r\n]/g, "")}"`,
  );
  return reply.send(Buffer.from(stored.data));
}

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

  app.post(
    "/api/v1/files/:id/signed-url",
    { preHandler: [requirePermission("files:read")] },
    async (request) => {
      const principal = principalOf(request);
      const parsedId = z.string().uuid().safeParse((request.params as { id?: string }).id);
      if (!parsedId.success) {
        throw new AppError("VALIDATION_FAILED", "invalid file id", parsedId.error.issues);
      }
      const { rowCount } = await ctx.db.query(
        `select 1 from platform.file_object where tenant_id = $1 and id = $2`,
        [principal.tenantId, parsedId.data],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "file not found");

      const expiresAt = new Date(Date.now() + DEFAULT_SIGNED_URL_TTL_SECONDS * 1000);
      const token = signFileToken(ctx.config.jwtSecret, {
        tenantId: principal.tenantId,
        fileId: parsedId.data,
        expiresAt,
      });
      return {
        url: `/api/v1/files/signed/${token}`,
        expiresAt: expiresAt.toISOString(),
      };
    },
  );

  app.get("/api/v1/files/signed/:token", async (request, reply) => {
    const token = (request.params as { token: string }).token;
    const result = verifyFileToken(ctx.config.jwtSecret, token);
    if (!result.ok) {
      if (result.reason === "expired") {
        reply.code(410);
        return reply.send({
          error: { code: "NOT_FOUND", message: "signed URL expired" },
        });
      }
      throw new AppError("NOT_FOUND", "signed URL not found");
    }

    const stored = await ctx.ports.files.get(result.tenantId, result.fileId);
    if (!stored) throw new AppError("NOT_FOUND", "signed URL not found");
    return sendFile(reply, stored);
  });

  app.get("/api/v1/files/:id", { preHandler: [requirePermission("files:read")] }, async (request, reply) => {
    const principal = principalOf(request);
    const params = request.params as { id: string };
    const stored = await ctx.ports.files.get(principal.tenantId, params.id);
    if (!stored) throw new AppError("NOT_FOUND", "file not found");
    return sendFile(reply, stored);
  });
}
