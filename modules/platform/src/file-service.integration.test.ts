import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@logistics/contracts";
import { FileService } from "./file-service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("file service", () => {
  const tenantId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  let pool: Pool;
  let directory: string;
  let service: FileService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    directory = await mkdtemp(join(tmpdir(), "logistics-files-"));
    service = new FileService(pool, directory, 8);
  });

  afterAll(async () => {
    await pool.query(`delete from platform.file_object where tenant_id = $1`, [tenantId]);
    await pool.end();
    await rm(directory, { recursive: true, force: true });
  });

  it("stores and reads a file by tenant", async () => {
    const saved = await service.save({
      tenantId,
      filename: "pod.png",
      contentType: "image/png",
      data: new Uint8Array([1, 2, 3]),
    });
    expect(saved.sizeBytes).toBe(3);

    const stored = await service.get(tenantId, saved.id);
    expect(stored?.meta.filename).toBe("pod.png");
    expect(Array.from(stored!.data)).toEqual([1, 2, 3]);

    const files = await readdir(join(directory, tenantId));
    expect(files).toContain(saved.id);
  });

  it("does not return a file to another tenant", async () => {
    const saved = await service.save({
      tenantId,
      filename: "a.txt",
      contentType: "text/plain",
      data: new Uint8Array([4]),
    });
    await expect(service.get(randomUUID(), saved.id)).resolves.toBeNull();
  });

  it("rejects files above the configured limit", async () => {
    await expect(
      service.save({
        tenantId,
        filename: "big.bin",
        contentType: "application/octet-stream",
        data: new Uint8Array(9),
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
