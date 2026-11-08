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
      contentType: "image/png",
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

  it("accepts image and PDF MIME types and rejects other content types", async () => {
    const pdf = await service.save({
      tenantId,
      filename: "document.pdf",
      contentType: "application/pdf; charset=binary",
      data: new Uint8Array([1]),
    });
    expect(pdf.contentType).toBe("application/pdf");

    await expect(
      service.save({
        tenantId,
        filename: "run.sh",
        contentType: "application/x-sh",
        data: new Uint8Array([1]),
      }),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE", status: 422 });
  });

  it("stores a file when the configured scanner exits zero", async () => {
    const scanned = new FileService(pool, directory, 1024, "true");
    const saved = await scanned.save({
      tenantId,
      filename: "scanned.png",
      contentType: "image/png",
      data: new Uint8Array([1, 2, 3]),
    });
    expect((await scanned.get(tenantId, saved.id))?.meta.filename).toBe("scanned.png");
  });

  it("rejects and removes a file when the configured scanner fails", async () => {
    const rejected = new FileService(pool, directory, 1024, "false");
    const tenantDirectory = join(directory, tenantId);
    const before = (await readdir(tenantDirectory)).sort();

    await expect(
      rejected.save({
        tenantId,
        filename: "infected.png",
        contentType: "image/png",
        data: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE", status: 422 });

    const after = (await readdir(tenantDirectory)).sort();
    expect(after).toEqual(before);
    const { rows } = await pool.query(
      `select count(*)::int as count from platform.file_object where tenant_id = $1 and filename = $2`,
      [tenantId, "infected.png"],
    );
    expect(Number(rows[0]?.["count"] ?? 0)).toBe(0);
  });
});
