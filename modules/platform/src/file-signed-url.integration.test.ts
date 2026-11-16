import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, FileObject, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerFileRoutes } from "./file-routes.ts";
import { signFileToken } from "./file-signature.ts";
import { FileService } from "./file-service.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("signed file URLs", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "signed-url-secret-0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "signed",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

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
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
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

    app = Fastify({ logger: false });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      request.principal = await service.authenticate(header.slice("Bearer ".length));
    });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        reply.code(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
    });
    const ctx = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      ports: {
        files,
        mdm: { getCustomer: async () => null },
        audit: { record: async () => undefined },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    await registerFileRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
      await pool?.query(`delete from platform.file_object where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    }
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

  async function tokenFor(user: UserRow): Promise<string> {
    const session = await service.issueSession({
      id: user.id,
      tenantId: user.tenant_id,
      roles: user.roles,
    });
    return session.token;
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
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
