import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, insertMdmRow, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId, seedItem } = env;

describe.skipIf(!env.databaseReady)("mdm item routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  let files: Map<string, string>;
  beforeEach(async () => { ({ app, auditRecords, files } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  async function seedItemPackage(
    itemId: string,
    o: { unit?: string; factor?: number; barcode?: string | null; isDefault?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "item_package", {
      id, tenant_id: tenantId, item_id: itemId, unit: o.unit ?? "BOX",
      factor: o.factor ?? 12, barcode: o.barcode ?? null, is_default: o.isDefault ?? false,
    });
    return id;
  }

  function seedFile(fileTenant: string = tenantId): string {
    const fileId = randomUUID();
    files.set(fileId, fileTenant);
    return fileId;
  }

  async function seedItemAttachment(
    itemId: string,
    fileId: string,
    o: { kind?: "IMAGE" | "SPEC" | "OTHER" } = {},
  ): Promise<string> {
    const id = randomUUID();
    await insertMdmRow(pool, "item_attachment", {
      id, tenant_id: tenantId, item_id: itemId, file_id: fileId, kind: o.kind ?? "OTHER",
    });
    return id;
  }

  it("creates an item package and records an audit entry", async () => {
    const itemId = await seedItem();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: {
        unit: "BOX",
        factor: 12,
        barcode: "6900000000000",
        isDefault: true,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      itemId,
      unit: "BOX",
      factor: 12,
      barcode: "6900000000000",
      isDefault: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "item_package.create",
      entity: "item_package",
      entityId: response.json().id,
    });
  });

  it("lists, updates and deletes item packages", async () => {
    const itemId = await seedItem();
    const packageId = await seedItemPackage(itemId, {
      unit: "BOX",
      factor: 12,
      isDefault: true,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${itemId}/packages`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: packageId, isDefault: true });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
      payload: { factor: 24, barcode: null, isDefault: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: packageId,
      factor: 24,
      barcode: null,
      isDefault: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.item_package where id = $1`,
      [packageId],
    );
    expect(stored.rows[0]["total"]).toBe(0);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "item_package.update",
      "item_package.delete",
    ]);
  });

  it("enforces one default package and unique units per item", async () => {
    const itemId = await seedItem();
    const first = await seedItemPackage(itemId, { unit: "BOX", isDefault: true });

    const secondDefault = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 24, isDefault: true },
    });
    expect(secondDefault.statusCode).toBe(409);

    const duplicateUnit = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "BOX", factor: 6 },
    });
    expect(duplicateUnit.statusCode).toBe(409);

    const unsetDefault = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${first}`,
      payload: { isDefault: false },
    });
    expect(unsetDefault.statusCode).toBe(200);

    const newDefault = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 24, isDefault: true },
    });
    expect(newDefault.statusCode).toBe(201);
  });

  it("rejects invalid item package requests", async () => {
    const itemId = await seedItem();
    const packageId = await seedItemPackage(itemId);

    const unknownItem = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${randomUUID()}/packages`,
    });
    expect(unknownItem.statusCode).toBe(404);

    const zeroFactor = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 0 },
    });
    expect(zeroFactor.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownPackage = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${randomUUID()}`,
      payload: { factor: 2 },
    });
    expect(unknownPackage.statusCode).toBe(404);

    const badPackageId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/not-a-uuid`,
    });
    expect(badPackageId.statusCode).toBe(400);
  });

  it("creates an item attachment and records an audit entry", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId, kind: "IMAGE" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ itemId, fileId, kind: "IMAGE" });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "item_attachment.create",
      entity: "item_attachment",
      entityId: response.json().id,
    });
  });

  it("lists and deletes item attachments", async () => {
    const itemId = await seedItem();
    const imageFile = seedFile();
    const specFile = seedFile();
    const attachmentId = await seedItemAttachment(itemId, imageFile, { kind: "IMAGE" });
    await seedItemAttachment(itemId, specFile, { kind: "SPEC" });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(2);
    expect(list.json().items[0]).toMatchObject({ id: attachmentId, fileId: imageFile, kind: "IMAGE" });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/attachments/${attachmentId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.item_attachment where id = $1`,
      [attachmentId],
    );
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual(["item_attachment.delete"]);
  });

  it("rejects invalid item attachment requests", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    await seedItemAttachment(itemId, fileId);

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId, kind: "OTHER" },
    });
    expect(duplicate.statusCode).toBe(409);

    const unknownItem = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${randomUUID()}/attachments`,
    });
    expect(unknownItem.statusCode).toBe(404);

    const unknownFile = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: randomUUID() },
    });
    expect(unknownFile.statusCode).toBe(404);

    const otherTenantFile = seedFile(otherTenantId);
    const foreignFile = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: otherTenantFile },
    });
    expect(foreignFile.statusCode).toBe(404);

    const badFileId = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: "not-a-uuid" },
    });
    expect(badFileId.statusCode).toBe(400);

    const badAttachmentId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/attachments/not-a-uuid`,
    });
    expect(badAttachmentId.statusCode).toBe(400);
  });

  it("uses OTHER as the default attachment kind", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: "OTHER" });
  });
});
