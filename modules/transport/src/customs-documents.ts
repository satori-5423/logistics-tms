import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, FilePort } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

/**
 * Customs and export paperwork attached to a waybill. The binary is uploaded
 * through the platform file service; this module only links an existing,
 * tenant-owned file to the waybill.
 */
export const CUSTOMS_DOCUMENT_KINDS = [
  "EXPORT_DECLARATION",
  "PACKING_LIST",
  "CERTIFICATE",
  "OTHER",
] as const;
export type CustomsDocumentKind = (typeof CUSTOMS_DOCUMENT_KINDS)[number];

export const CreateCustomsDocumentInputSchema = z.object({
  fileId: z.string().uuid(),
  kind: z.enum(CUSTOMS_DOCUMENT_KINDS),
  referenceNo: z.string().trim().max(64).nullish(),
});
export type CreateCustomsDocumentInput = z.infer<typeof CreateCustomsDocumentInputSchema>;

export interface CustomsDocument {
  id: string;
  waybillNo: string;
  kind: CustomsDocumentKind;
  fileId: string;
  referenceNo: string | null;
  createdAt: string;
}

interface CustomsDocumentRow {
  id: string;
  waybill_no: string;
  kind: CustomsDocumentKind;
  file_id: string;
  reference_no: string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export function mapCustomsDocument(row: CustomsDocumentRow): CustomsDocument {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    kind: row.kind,
    fileId: row.file_id,
    referenceNo: row.reference_no,
    createdAt: iso(row.created_at),
  };
}

const CUSTOMS_DOCUMENT_COLUMNS = `id, waybill_no, kind, file_id, reference_no, created_at`;

export class CustomsDocumentService {
  constructor(
    private readonly db: Db,
    private readonly files: FilePort,
  ) {}

  async list(tenantId: string, waybillNo: string): Promise<CustomsDocument[]> {
    const { rows } = await this.db.query<CustomsDocumentRow>(
      `select ${CUSTOMS_DOCUMENT_COLUMNS}
         from transport.customs_document
        where tenant_id = $1 and waybill_no = $2
        order by created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapCustomsDocument);
  }

  async create(
    tenantId: string,
    waybillNo: string,
    input: CreateCustomsDocumentInput,
  ): Promise<CustomsDocument> {
    // Files are resolved through the tenant scoped port: a file that belongs to
    // another tenant is indistinguishable from a missing one.
    const file = await this.files.get(tenantId, input.fileId);
    if (!file) throw new AppError("NOT_FOUND", "file not found");

    try {
      const { rows } = await this.db.query<CustomsDocumentRow>(
        `insert into transport.customs_document (id, tenant_id, waybill_no, kind, file_id, reference_no)
         values ($1, $2, $3, $4, $5, $6)
         returning ${CUSTOMS_DOCUMENT_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          waybillNo,
          input.kind,
          input.fileId,
          input.referenceNo ? input.referenceNo : null,
        ],
      );
      return mapCustomsDocument(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "file already attached to this waybill");
      throw error;
    }
  }

  async remove(tenantId: string, waybillNo: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from transport.customs_document
        where tenant_id = $1 and waybill_no = $2 and id = $3`,
      [tenantId, waybillNo, id],
    );
    return Boolean(rowCount);
  }
}
