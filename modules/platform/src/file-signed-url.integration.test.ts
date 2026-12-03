import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";

import { join } from "node:path";

import { tmpdir } from "node:os";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig, FileObject } from "@logistics/contracts";

import { registerFileRoutes } from "./file-routes.ts";
import { signFileToken } from "./file-signature.ts";
import { FileService } from "./file-service.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

describeWithDb("signed file URLs", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "signed" });

  let pool: Pool;
  let service: PlatformService;
  let files: FileService;
  let app: FastifyInstance;
  let directory: string;
  let fileA: FileObject;
  let fileB: FileObject;
  let staffToken: string;
  let customerToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "signed-a"],
      [tenantB, "signed-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Signed URL ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    const staff = await createUser(tenantA, "staff", ["staff"]);
    const customer = await createUser(tenantA, "customer", ["customer"]);
    staffToken = await tokenFor(staff);
    customerToken = await tokenFor(customer);

    directory = await mkdtemp(join(tmpdir(), "logistics-signed-"));
    files = new FileService(pool, directory, 1024);
    fileA = await files.save({
      tenantId: tenantA,
      filename: "pod.png",
      contentType: "image/png",
      data: new Uint8Array([1, 2, 3]),
    });
    fileB = await files.save({
      tenantId: tenantB,
      filename: "other.png",
      contentType: "image/png",
      data: new Uint8Array([4, 5]),
    });

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config, ports: { files } });
    await registerFileRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
    await rm(directory, { recursive: true, force: true });
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"staff" | "customer">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
  }

  it("issues a signed URL and serves the file without login", async () => {
    const signed = await app.inject({
      method: "POST",
      url: `/api/v1/files/${fileA.id}/signed-url`,
      headers: auth(staffToken),
    });
    expect(signed.statusCode).toBe(200);
    const body = signed.json() as { url: string; expiresAt: string };
    expect(body.url).toMatch(/^\/api\/v1\/files\/signed\//);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60 * 1000);

    const download = await app.inject({ method: "GET", url: body.url });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toContain("image/png");
    expect(download.headers["x-content-type-options"]).toBe("nosniff");
    expect(Array.from(download.rawPayload)).toEqual([1, 2, 3]);
  });

  it("rejects invalid, tampered, expired and cross-tenant tokens", async () => {
    const invalid = await app.inject({ method: "GET", url: "/api/v1/files/signed/not-a-token" });
    expect(invalid.statusCode).toBe(404);

    const validToken = signFileToken(config.jwtSecret, {
      tenantId: tenantA,
      fileId: fileA.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const [payload, signature] = validToken.split(".");
    const tampered = `${payload}.${signature}x`;
    expect((await app.inject({ method: "GET", url: `/api/v1/files/signed/${tampered}` })).statusCode).toBe(404);

    const expired = signFileToken(config.jwtSecret, {
      tenantId: tenantA,
      fileId: fileA.id,
      expiresAt: new Date(Date.now() - 1_000),
    });
    expect((await app.inject({ method: "GET", url: `/api/v1/files/signed/${expired}` })).statusCode).toBe(410);

    const crossTenant = signFileToken(config.jwtSecret, {
      tenantId: tenantB,
      fileId: fileA.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/files/signed/${crossTenant}` })).statusCode,
    ).toBe(404);

    const foreignFile = signFileToken(config.jwtSecret, {
      tenantId: tenantA,
      fileId: fileB.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/files/signed/${foreignFile}` })).statusCode,
    ).toBe(404);
  });

  it("requires file read permission to create signed URLs", async () => {
    const anonymous = await app.inject({
      method: "POST",
      url: `/api/v1/files/${fileA.id}/signed-url`,
    });
    expect(anonymous.statusCode).toBe(401);

    const customer = await app.inject({
      method: "POST",
      url: `/api/v1/files/${fileA.id}/signed-url`,
      headers: auth(customerToken),
    });
    expect(customer.statusCode).toBe(403);

    const missing = await app.inject({
      method: "POST",
      url: `/api/v1/files/${randomUUID()}/signed-url`,
      headers: auth(staffToken),
    });
    expect(missing.statusCode).toBe(404);
  });
});
