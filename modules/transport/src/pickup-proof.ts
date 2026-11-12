import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuditPort, Db, FilePort } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

/**
 * Pickup credential: a short lived six digit code issued for a waybill and the
 * proof (optional photo, receiver) recorded when the driver collects it.
 * Codes are single use and consumed in the same transaction as the proof.
 */

export const PICKUP_CODE_TTL_MINUTES = 30;
const PICKUP_CODE_LENGTH = 6;

export const CreatePickupProofInputSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "pickup code must be 6 digits"),
  photoFileId: z.string().uuid().nullish(),
  receivedBy: z.string().trim().max(120).nullish(),
});
export type CreatePickupProofInput = z.infer<typeof CreatePickupProofInputSchema>;

export interface IssuedPickupCode {
  code: string;
  expiresAt: string;
}

export interface PickupProof {
  id: string;
  waybillNo: string;
  code: string;
  photoFileId: string | null;
  receivedBy: string | null;
  capturedAt: string;
  createdAt: string;
}

interface PickupCodeRow {
  id: string;
  code: string;
  expires_at: Date | string;
}

interface PickupProofRow {
  id: string;
  waybill_no: string;
  code: string;
  photo_file_id: string | null;
  received_by: string | null;
  captured_at: Date | string;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export function mapPickupProof(row: PickupProofRow): PickupProof {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    code: row.code,
    photoFileId: row.photo_file_id,
    receivedBy: row.received_by,
    capturedAt: iso(row.captured_at),
    createdAt: iso(row.created_at),
  };
}

/** Always a six digit string with leading zeros, e.g. 42 -> "000042". */
export function generatePickupCode(random: () => number = () => randomInt(0, 10 ** PICKUP_CODE_LENGTH)): string {
  const value = random();
  if (!Number.isInteger(value) || value < 0 || value >= 10 ** PICKUP_CODE_LENGTH) {
    throw new Error("pickup code generator must return an integer in [0, 999999]");
  }
  return String(value).padStart(PICKUP_CODE_LENGTH, "0");
}

export function pickupCodeExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + PICKUP_CODE_TTL_MINUTES * 60 * 1000);
}

export class PickupProofService {
  constructor(
    private readonly db: Db,
    private readonly files: FilePort,
    private readonly audit: AuditPort,
  ) {}

  /** Invalidates any previous unused code so only the newest one works. */
  async issueCode(tenantId: string, waybillNo: string, actorUserId?: string): Promise<IssuedPickupCode> {
    const code = generatePickupCode();
    const expiresAt = pickupCodeExpiry();

    const { rows } = await withTransaction(this.db, async (client) => {
      await client.query(
        `update transport.pickup_code set used_at = now()
          where tenant_id = $1 and waybill_no = $2 and used_at is null`,
        [tenantId, waybillNo],
      );
      return client.query<PickupCodeRow>(
        `insert into transport.pickup_code (id, tenant_id, waybill_no, code, expires_at)
         values ($1, $2, $3, $4, $5)
         returning id, code, expires_at`,
        [randomUUID(), tenantId, waybillNo, code, expiresAt.toISOString()],
      );
    });
    await this.audit.record({
      tenantId,
      actorUserId,
      action: "pickup_code.create",
      entity: "waybill",
      entityId: waybillNo,
      data: { expiresAt: iso(rows[0]!.expires_at) },
    });
    return { code: rows[0]!.code, expiresAt: iso(rows[0]!.expires_at) };
  }

  async getProof(tenantId: string, waybillNo: string): Promise<PickupProof | null> {
    const { rows } = await this.db.query<PickupProofRow>(
      `select id, waybill_no, code, photo_file_id, received_by, captured_at, created_at
         from transport.pickup_proof
        where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );
    return rows[0] ? mapPickupProof(rows[0]) : null;
  }

  async recordProof(
    tenantId: string,
    waybillNo: string,
    input: CreatePickupProofInput,
    actorUserId?: string,
  ): Promise<PickupProof> {
    if (input.photoFileId) {
      // Tenant scoped lookup: a file from another tenant is simply not found.
      const file = await this.files.get(tenantId, input.photoFileId);
      if (!file) throw new AppError("NOT_FOUND", "file not found");
    }

    let proof: PickupProof;
    try {
      const row = await withTransaction(this.db, async (client) => {
        const { rows: existing } = await client.query(
          `select id from transport.pickup_proof where tenant_id = $1 and waybill_no = $2`,
          [tenantId, waybillNo],
        );
        if (existing[0]) throw new AppError("CONFLICT", "pickup proof already recorded");

        const { rows: codes } = await client.query<PickupCodeRow>(
          `select id, code, expires_at
             from transport.pickup_code
            where tenant_id = $1 and waybill_no = $2 and used_at is null
            order by created_at desc
            limit 1`,
          [tenantId, waybillNo],
        );
        const codeRow = codes[0];
        if (!codeRow) throw new AppError("UNPROCESSABLE", "no active pickup code");
        if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
          throw new AppError("UNPROCESSABLE", "pickup code expired");
        }
        if (codeRow.code !== input.code) throw new AppError("UNPROCESSABLE", "invalid pickup code");

        const consumed = await client.query(
          `update transport.pickup_code set used_at = now()
            where id = $1 and used_at is null`,
          [codeRow.id],
        );
        if (!consumed.rowCount) throw new AppError("UNPROCESSABLE", "pickup code already used");

        const { rows } = await client.query<PickupProofRow>(
          `insert into transport.pickup_proof
             (id, tenant_id, waybill_no, code, photo_file_id, received_by, captured_at)
           values ($1, $2, $3, $4, $5, $6, now())
           returning id, waybill_no, code, photo_file_id, received_by, captured_at, created_at`,
          [
            randomUUID(),
            tenantId,
            waybillNo,
            input.code,
            input.photoFileId ?? null,
            input.receivedBy ? input.receivedBy : null,
          ],
        );
        return rows[0]!;
      });
      proof = mapPickupProof(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "pickup proof already recorded");
      throw error;
    }

    await this.audit.record({
      tenantId,
      actorUserId,
      action: "pickup_proof.record",
      entity: "waybill",
      entityId: waybillNo,
      data: { photoFileId: proof.photoFileId, receivedBy: proof.receivedBy },
    });
    return proof;
  }
}
