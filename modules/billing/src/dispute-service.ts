import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

export type DisputeStatus = "OPEN" | "UNDER_REVIEW" | "ACCEPTED" | "REJECTED";

export interface Dispute {
  id: string;
  invoiceId: string;
  chargeId: string | null;
  reason: string;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDisputeInput {
  invoiceId: string;
  chargeId?: string | null;
  reason: string;
}

export interface UpdateDisputeInput {
  status?: DisputeStatus;
  resolutionNote?: string | null;
}

export interface DisputeFilter {
  status?: DisputeStatus;
  invoiceId?: string;
}

interface DisputeRow {
  id: string;
  invoice_id: string;
  charge_id: string | null;
  reason: string;
  status: DisputeStatus;
  resolution_note: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const DISPUTE_COLUMNS = `
  id, invoice_id, charge_id, reason, status, resolution_note, created_at, updated_at
`;

const NEXT_STATUSES: Record<DisputeStatus, readonly DisputeStatus[]> = {
  OPEN: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["ACCEPTED", "REJECTED"],
  ACCEPTED: [],
  REJECTED: [],
};

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapDispute(row: DisputeRow): Dispute {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    chargeId: row.charge_id,
    reason: row.reason,
    status: row.status,
    resolutionNote: row.resolution_note,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export class DisputeService {
  constructor(private readonly db: Db) {}

  async create(tenantId: string, input: CreateDisputeInput): Promise<Dispute> {
    await this.requireInvoice(tenantId, input.invoiceId);
    if (input.chargeId) {
      await this.requireCharge(tenantId, input.chargeId);
    }

    const { rows } = await this.db.query<DisputeRow>(
      `insert into billing.dispute
         (id, tenant_id, invoice_id, charge_id, reason)
       values ($1, $2, $3, $4, $5)
       returning ${DISPUTE_COLUMNS}`,
      [randomUUID(), tenantId, input.invoiceId, input.chargeId ?? null, input.reason],
    );
    return mapDispute(rows[0]!);
  }

  async list(tenantId: string, filter: DisputeFilter): Promise<Dispute[]> {
    const { rows } = await this.db.query<DisputeRow>(
      `select ${DISPUTE_COLUMNS} from billing.dispute
        where tenant_id = $1
          and ($2::text is null or status = $2)
          and ($3::uuid is null or invoice_id = $3)
        order by created_at desc, id`,
      [tenantId, filter.status ?? null, filter.invoiceId ?? null],
    );
    return rows.map(mapDispute);
  }

  async update(tenantId: string, id: string, input: UpdateDisputeInput): Promise<Dispute | null> {
    return withTransaction(this.db, async (db) => {
      const existing = await db.query<DisputeRow>(
        `select ${DISPUTE_COLUMNS} from billing.dispute
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const current = existing.rows[0];
      if (!current) return null;

      const status = input.status ?? current.status;
      if (input.status && input.status !== current.status) {
        if (!NEXT_STATUSES[current.status].includes(input.status)) {
          throw new AppError(
            "CONFLICT",
            `dispute cannot move from ${current.status} to ${input.status}`,
          );
        }
      }
      const resolutionNote =
        input.resolutionNote !== undefined ? input.resolutionNote : current.resolution_note;

      const { rows } = await db.query<DisputeRow>(
        `update billing.dispute
            set status = $3, resolution_note = $4, updated_at = now()
          where tenant_id = $1 and id = $2
          returning ${DISPUTE_COLUMNS}`,
        [tenantId, id, status, resolutionNote],
      );
      return mapDispute(rows[0]!);
    });
  }

  private async requireInvoice(tenantId: string, invoiceId: string): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(
      `select id from billing.invoice where tenant_id = $1 and id = $2`,
      [tenantId, invoiceId],
    );
    if (!rows[0]) {
      throw new AppError("NOT_FOUND", "invoice not found");
    }
  }

  private async requireCharge(tenantId: string, chargeId: string): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(
      `select id from billing.charge where tenant_id = $1 and id = $2`,
      [tenantId, chargeId],
    );
    if (!rows[0]) {
      throw new AppError("NOT_FOUND", "charge not found");
    }
  }
}
