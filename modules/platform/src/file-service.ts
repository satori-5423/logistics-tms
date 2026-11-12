import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db, FileObject, FilePort, SaveFileInput, StoredFile } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { QuotaExceededError } from "./quota.ts";

const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);
const SCAN_TIMEOUT_MS = 30_000;

function normalizeContentType(value: string): string {
  return value.split(";")[0]!.trim().toLowerCase();
}

interface FileRow {
  id: string;
  tenant_id: string;
  filename: string;
  content_type: string;
  size_bytes: number | string;
  storage_path: string;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapFile(row: FileRow): FileObject {
  return {
    id: row.id,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: iso(row.created_at),
  };
}

/**
 * Local disk storage. Files are addressed by their generated id, so the user
 * supplied filename never participates in path construction.
 */
export class FileService implements FilePort {
  constructor(
    private readonly db: Db,
    private readonly root: string,
    private readonly maxBytes: number,
    private readonly scanCommand: string | null = null,
  ) {}

  private async scan(path: string): Promise<boolean> {
    if (!this.scanCommand) return true;
    return new Promise((resolve) => {
      execFile(
        "/bin/sh",
        ["-c", `${this.scanCommand} "$@"`, "sh", path],
        { timeout: SCAN_TIMEOUT_MS },
        (error) => resolve(error === null),
      );
    });
  }

  private async assertStorageQuota(tenantId: string, sizeBytes: number): Promise<void> {
    const { rows } = await this.db.query<{ max_storage_bytes: number | string | null }>(
      `select max_storage_bytes from platform.tenant_quota where tenant_id = $1`,
      [tenantId],
    );
    const raw = rows[0]?.["max_storage_bytes"];
    if (raw == null) return;
    const max = Number(raw);
    const { rows: usageRows } = await this.db.query<{ used: number | string }>(
      `select coalesce(sum(size_bytes), 0)::bigint as used
         from platform.file_object
        where tenant_id = $1`,
      [tenantId],
    );
    const used = Number(usageRows[0]?.["used"] ?? 0);
    if (used + sizeBytes > max) {
      throw new QuotaExceededError(
        `storage quota exceeded: ${used + sizeBytes} of ${max} bytes`,
      );
    }
  }

  async save(input: SaveFileInput): Promise<FileObject> {
    if (input.data.byteLength === 0) throw new AppError("VALIDATION_FAILED", "empty file");
    if (input.data.byteLength > this.maxBytes) {
      throw new AppError("UNPROCESSABLE", `file exceeds the ${this.maxBytes} byte limit`);
    }
    const contentType = normalizeContentType(input.contentType);
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      throw new AppError("UNPROCESSABLE", `unsupported file type: ${contentType || "unknown"}`);
    }
    await this.assertStorageQuota(input.tenantId, input.data.byteLength);

    const id = randomUUID();
    const directory = join(this.root, input.tenantId);
    const storagePath = join(directory, id);
    await mkdir(directory, { recursive: true });
    await writeFile(storagePath, input.data);

    if (!(await this.scan(storagePath))) {
      await rm(storagePath, { force: true });
      throw new AppError("UNPROCESSABLE", "file failed security scan");
    }

    try {
      const { rows } = await this.db.query<FileRow>(
        `insert into platform.file_object
           (id, tenant_id, owner_entity, owner_id, filename, content_type, size_bytes, storage_path)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning *`,
        [
          id,
          input.tenantId,
          input.ownerEntity ?? null,
          input.ownerId ?? null,
          input.filename.slice(0, 255),
          contentType,
          input.data.byteLength,
          storagePath,
        ],
      );
      return mapFile(rows[0]!);
    } catch (error) {
      await rm(storagePath, { force: true });
      throw error;
    }
  }

  async get(tenantId: string, fileId: string): Promise<StoredFile | null> {
    const { rows } = await this.db.query<FileRow>(
      `select * from platform.file_object where tenant_id = $1 and id = $2`,
      [tenantId, fileId],
    );
    const row = rows[0];
    if (!row) return null;
    const data = await readFile(row.storage_path);
    return { meta: mapFile(row), data: new Uint8Array(data) };
  }
}
