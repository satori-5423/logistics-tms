import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";

/**
 * Batch movement ledger. Every operation that changes the quantity of a batch
 * records a signed movement so the traceability endpoint can reconstruct it.
 */

export const BATCH_MOVEMENT_KINDS = [
  "RECEIVE",
  "ASN_RECEIVE",
  "ADJUSTMENT",
  "RETURN_GOOD",
  "KIT_ASSEMBLE_CONSUME",
  "KIT_ASSEMBLE_PRODUCE",
  "KIT_DISASSEMBLE_CONSUME",
  "KIT_DISASSEMBLE_PRODUCE",
  "ALLOCATION_COMMIT",
  "CYCLE_COUNT",
  "TRANSFER_OUT",
  "TRANSFER_IN",
] as const;
export type BatchMovementKind = (typeof BATCH_MOVEMENT_KINDS)[number];

export interface BatchMovementInput {
  tenantId: string;
  batch: string;
  itemId: string;
  warehouseId: string;
  /** Signed: positive incoming, negative outgoing. */
  quantity: number;
  kind: BatchMovementKind;
  referenceType?: string;
  referenceId?: string;
}

export async function recordBatchMovement(db: Db, input: BatchMovementInput): Promise<void> {
  await db.query(
    `insert into inbound.batch_movement
       (id, tenant_id, batch, item_id, warehouse_id, quantity, kind, reference_type, reference_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      randomUUID(),
      input.tenantId,
      input.batch,
      input.itemId,
      input.warehouseId,
      input.quantity,
      input.kind,
      input.referenceType ?? null,
      input.referenceId ?? null,
    ],
  );
}
