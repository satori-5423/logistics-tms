import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, PageQuerySchema } from "@logistics/contracts";
import {
  parseBody, parseQuery, requirePermission, tenantOf, withTransaction,
} from "@logistics/module-platform";
import { MdmRepository, mapItem } from "../repository.ts";
import {
  CreateItemAttachmentInput, CreateItemInput, CreateItemPackageInput, CustomerAsOfQuery,
  UpdateItemInput, UpdateItemPackageInput,
} from "../schemas.ts";
import {
  parseId, lookupId, parsePackageId, parseAttachmentId, isUniqueViolation, recordAudit,
  ensureItemExists, packageConflict, businessDateOf,
} from "./shared.ts";

export function registerItemRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/items/:id/packages",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const items = await repository.listItemPackages(tenantId, itemId);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/items/:id/packages",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const input = parseBody(CreateItemPackageInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      let itemPackage;
      try {
        itemPackage = await repository.createItemPackage(tenantId, itemId, input);
      } catch (error) {
        const conflict = packageConflict(error);
        if (conflict) throw conflict;
        throw error;
      }
      await recordAudit(ctx, request, "item_package.create", "item_package", itemPackage.id, {
        itemId,
        unit: itemPackage.unit,
        factor: itemPackage.factor,
        isDefault: itemPackage.isDefault,
      });
      reply.code(201);
      return itemPackage;
    },
  );

  app.patch(
    "/api/v1/mdm/items/:id/packages/:packageId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const packageId = parsePackageId(request.params);
      const input = parseBody(UpdateItemPackageInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      let itemPackage;
      try {
        itemPackage = await repository.updateItemPackage(tenantId, itemId, packageId, input);
      } catch (error) {
        const conflict = packageConflict(error);
        if (conflict) throw conflict;
        throw error;
      }
      if (!itemPackage) throw new AppError("NOT_FOUND", "item package not found");
      await recordAudit(ctx, request, "item_package.update", "item_package", packageId, {
        itemId,
        fields: Object.keys(input),
      });
      return itemPackage;
    },
  );

  app.delete(
    "/api/v1/mdm/items/:id/packages/:packageId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const packageId = parsePackageId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const deleted = await repository.deleteItemPackage(tenantId, itemId, packageId);
      if (!deleted) throw new AppError("NOT_FOUND", "item package not found");
      await recordAudit(ctx, request, "item_package.delete", "item_package", packageId, {
        itemId,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/items/:id/attachments",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const items = await repository.listItemAttachments(tenantId, itemId);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/items/:id/attachments",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const input = parseBody(CreateItemAttachmentInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      const file = await ctx.ports.files.get(tenantId, input.fileId);
      if (!file) throw new AppError("NOT_FOUND", "file not found");
      let attachment;
      try {
        attachment = await repository.createItemAttachment(tenantId, itemId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "file is already attached to this item");
        }
        throw error;
      }
      await recordAudit(ctx, request, "item_attachment.create", "item_attachment", attachment.id, {
        itemId,
        fileId: attachment.fileId,
        kind: attachment.kind,
      });
      reply.code(201);
      return attachment;
    },
  );

  app.delete(
    "/api/v1/mdm/items/:id/attachments/:attachmentId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const attachmentId = parseAttachmentId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const deleted = await repository.deleteItemAttachment(tenantId, itemId, attachmentId);
      if (!deleted) throw new AppError("NOT_FOUND", "item attachment not found");
      await recordAudit(ctx, request, "item_attachment.delete", "item_attachment", attachmentId, {
        itemId,
      });
      return { ok: true };
    },
  );

  app.get("/api/v1/mdm/items", { preHandler: [requirePermission("mdm:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const query = parseQuery(PageQuerySchema, request.query);
    const like = `%${query.q ?? ""}%`;
    const { rows } = await db.query(
      `select * from mdm.item
        where tenant_id = $1 and ($2 = '%%' or name ilike $2 or sku ilike $2)
        order by created_at desc limit $3 offset $4`,
      [tenantId, like, query.pageSize ?? 20, ((query.page ?? 1) - 1) * (query.pageSize ?? 20)],
    );
    const { rows: countRows } = await db.query(
      `select count(*)::int as total from mdm.item
        where tenant_id = $1 and ($2 = '%%' or name ilike $2 or sku ilike $2)`,
      [tenantId, like],
    );
    return {
      items: rows.map(mapItem),
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      total: Number(countRows[0]?.["total"] ?? 0),
    };
  });

  app.get("/api/v1/mdm/items/:id", { preHandler: [requirePermission("mdm:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const id = lookupId(request.params);
    if (!id) throw new AppError("NOT_FOUND", "item not found");
    const query = parseQuery(CustomerAsOfQuery, request.query);
    const item = query.asOf
      ? await repository.getItemAsOf(tenantId, id, query.asOf)
      : await repository.getItem(tenantId, id);
    if (!item) throw new AppError("NOT_FOUND", "item not found");
    return item;
  });

  app.post("/api/v1/mdm/items", { preHandler: [requirePermission("mdm:write")] }, async (request, reply) => {
    const tenantId = tenantOf(request);
    const input = parseBody(CreateItemInput, request.body);
    const effectiveDate = businessDateOf(ctx.clock);
    try {
      const item = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.createItem(tenantId, input, effectiveDate);
      });
      reply.code(201);
      return item;
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "sku already exists");
      throw error;
    }
  });

  app.patch("/api/v1/mdm/items/:id", { preHandler: [requirePermission("mdm:write")] }, async (request) => {
    const tenantId = tenantOf(request);
    const id = parseId(request.params);
    const input = parseBody(UpdateItemInput, request.body);
    const effectiveDate = businessDateOf(ctx.clock);
    let item;
    try {
      item = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.updateItem(tenantId, id, input, effectiveDate);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "sku already exists");
      throw error;
    }
    if (!item) throw new AppError("NOT_FOUND", "item not found");
    await recordAudit(ctx, request, "item.update", "item", id, { fields: Object.keys(input) });
    return item;
  });

  app.post("/api/v1/mdm/items/:id/archive", { preHandler: [requirePermission("mdm:write")] }, async (request) => {
    const tenantId = tenantOf(request);
    const id = parseId(request.params);
    const item = await repository.archiveItem(tenantId, id);
    if (!item) throw new AppError("NOT_FOUND", "item not found");
    await recordAudit(ctx, request, "item.archive", "item", id, { active: false });
    return { ok: true };
  });
}
