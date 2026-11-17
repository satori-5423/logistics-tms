import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";
import { recordBatchMovement } from "./batch-movements.ts";

/**
 * Cycle counting: create a snapshot of current stock, count lines, submit for
 * review, then approve to apply counted - expected to qty_on_hand.
 */

export const CycleCountStatusSchema = z.enum([
  "DRAFT",
  "COUNTING",
  "REVIEW",
  "COMPLETED",
  "CANCELLED",
]);
export type CycleCountStatus = z.infer<typeof CycleCountStatusSchema>;

export const CreateCycleCountInputSchema = z.object({
  warehouseId: z.string().uuid(),
  itemIds: z.array(z.string().uuid()).min(1).max(500).optional(),
});
export type CreateCycleCountInput = z.infer<typeof CreateCycleCountInputSchema>;

export const UpdateCycleCountLineInputSchema = z.object({
  countedQuantity: z.number().int().min(0),
});
export type UpdateCycleCountLineInput = z.infer<typeof UpdateCycleCountLineInputSchema>;

export const ListCycleCountsQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  status: CycleCountStatusSchema.optional(),
});
export type ListCycleCountsQuery = z.infer<typeof ListCycleCountsQuerySchema>;

export interface CycleCountSummary {
  id: string;
  warehouseId: string;
  status: CycleCountStatus;
  lineCount: number;
  countedLines: number;
  createdAt: string;
  completedAt: string | null;
}

export interface CycleCountLine {
  id: string;
  stockId: string;
  itemId: string;
  itemName: string;
  batch: string | null;
  expectedQty: number;
  countedQty: number | null;
  difference: number | null;
}

export interface CycleCount extends CycleCountSummary {
  lines: CycleCountLine[];
}

interface CycleCountRow {
  id: string;
  warehouse_id: string;
  status: CycleCountStatus;
  created_at: Date | string;
  completed_at: Date | string | null;
}

interface CycleCountSummaryRow extends CycleCountRow {
  line_count: number | string;
  counted_lines: number | string;
}

interface CycleCountLineRow {
  id: string;
  stock_id: string;
  item_id: string;
  batch: string;
  expected_qty: number;
  counted_qty: number | null;
  difference: number | null;
}

interface SnapshotRow {
  id: string;
  item_id: string;
  batch: string;
  qty_on_hand: number;
}

function mapSummary(row: CycleCountSummaryRow): CycleCountSummary {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    status: row.status,
    lineCount: Number(row.line_count),
    countedLines: Number(row.counted_lines),
    createdAt: toIso(row.created_at),
    completedAt: row.completed_at === null ? null : toIso(row.completed_at),
  };
}

function mapLine(row: CycleCountLineRow, itemName: string): CycleCountLine {
  return {
    id: row.id,
    stockId: row.stock_id,
    itemId: row.item_id,
    itemName,
    batch: row.batch === "" ? null : row.batch,
    expectedQty: row.expected_qty,
    countedQty: row.counted_qty,
    difference: row.difference,
  };
}

export class CycleCountService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string, query: ListCycleCountsQuery): Promise<CycleCountSummary[]> {
    const { rows } = await this.db.query<CycleCountSummaryRow>(
      `select c.*,
              count(l.id)::int as line_count,
              count(l.counted_qty)::int as counted_lines
         from inbound.cycle_count c
         left join inbound.cycle_count_line l
           on l.cycle_count_id = c.id and l.tenant_id = c.tenant_id
        where c.tenant_id = $1
          and ($2::uuid is null or c.warehouse_id = $2)
          and ($3::text is null or c.status = $3)
        group by c.id
        order by c.created_at desc, c.id asc
        limit 500`,
      [tenantId, query.warehouseId ?? null, query.status ?? null],
    );
    return rows.map(mapSummary);
  }

  async get(tenantId: string, id: string): Promise<CycleCount | null> {
    const { rows } = await this.db.query<CycleCountRow>(
      `select * from inbound.cycle_count where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const lines = await this.loadLines(this.db, tenantId, id);
    return this.hydrate(tenantId, row, lines);
  }

  /** Snapshot current stock rows for a warehouse into a DRAFT count. */
  async create(tenantId: string, input: CreateCycleCountInput): Promise<CycleCount> {
    const id = await withTransaction(this.db, async (client) => {
      const { rows: snapshot } = await client.query<SnapshotRow>(
        `select id, item_id, batch, qty_on_hand
           from inbound.stock
          where tenant_id = $1 and warehouse_id = $2
            and ($3::uuid[] is null or item_id = any($3))
          order by item_id asc, batch asc, id asc`,
        [tenantId, input.warehouseId, input.itemIds ?? null],
      );
      if (snapshot.length === 0) {
        throw new AppError("UNPROCESSABLE", "no stock lines to count", {
          warehouseId: input.warehouseId,
        });
      }

      const countId = randomUUID();
      await client.query(
        `insert into inbound.cycle_count (id, tenant_id, warehouse_id) values ($1, $2, $3)`,
        [countId, tenantId, input.warehouseId],
      );
      for (const row of snapshot) {
        await client.query(
          `insert into inbound.cycle_count_line
             (id, tenant_id, cycle_count_id, stock_id, item_id, batch, expected_qty)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [randomUUID(), tenantId, countId, row.id, row.item_id, row.batch, row.qty_on_hand],
        );
      }
      return countId;
    });

    const count = await this.get(tenantId, id);
    if (!count) throw new AppError("INTERNAL", "cycle count disappeared after create");
    return count;
  }

  /** Record a counted quantity. The first count moves DRAFT to COUNTING. */
  async updateLine(
    tenantId: string,
    id: string,
    lineId: string,
    input: UpdateCycleCountLineInput,
  ): Promise<CycleCount> {
    await withTransaction(this.db, async (client) => {
      const count = await this.lockCount(client, tenantId, id);
      if (count.status !== "DRAFT" && count.status !== "COUNTING") {
        throw new AppError("CONFLICT", "cycle count is not editable");
      }
      const updated = await client.query(
        `update inbound.cycle_count_line
            set counted_qty = $4, difference = $4 - expected_qty
          where tenant_id = $1 and cycle_count_id = $2 and id = $3`,
        [tenantId, id, lineId, input.countedQuantity],
      );
      if (updated.rowCount === 0) throw new AppError("NOT_FOUND", "cycle count line not found");
      if (count.status === "DRAFT") {
        await client.query(
          `update inbound.cycle_count set status = 'COUNTING' where tenant_id = $1 and id = $2`,
          [tenantId, id],
        );
      }
    });
    const count = await this.get(tenantId, id);
    if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
    return count;
  }

  /** COUNTING -> REVIEW, requiring every line to be counted. */
  async submit(tenantId: string, id: string): Promise<CycleCount> {
    await withTransaction(this.db, async (client) => {
      const count = await this.lockCount(client, tenantId, id);
      if (count.status !== "COUNTING") {
        throw new AppError("CONFLICT", "only a counting cycle count can be submitted");
      }
      const lines = await this.loadLines(client, tenantId, id);
      const missing = lines.filter((line) => line.counted_qty === null).map((line) => line.id);
      if (missing.length > 0) {
        throw new AppError("UNPROCESSABLE", "every cycle count line must be counted", { missing });
      }
      await client.query(
        `update inbound.cycle_count set status = 'REVIEW' where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const count = await this.get(tenantId, id);
    if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
    return count;
  }

  /** REVIEW -> COMPLETED, applying counted - expected to qty_on_hand. */
  async approve(tenantId: string, id: string): Promise<CycleCount> {
    await withTransaction(this.db, async (client) => {
      const count = await this.lockCount(client, tenantId, id);
      if (count.status !== "REVIEW") {
        throw new AppError("CONFLICT", "only a review cycle count can be approved");
      }
      const lines = await this.loadLines(client, tenantId, id);
      for (const line of lines) {
        if (line.counted_qty === null) {
          throw new AppError("UNPROCESSABLE", "every cycle count line must be counted", {
            lineId: line.id,
          });
        }
        const { rows: stockRows } = await client.query<{
          qty_on_hand: number;
          qty_allocated: number;
          batch: string;
          item_id: string;
          warehouse_id: string;
        }>(
          `select qty_on_hand, qty_allocated, batch, item_id, warehouse_id
             from inbound.stock
            where tenant_id = $1 and id = $2
            for update`,
          [tenantId, line.stock_id],
        );
        const stock = stockRows[0];
        if (!stock) throw new AppError("NOT_FOUND", "stock not found");

        const counted = line.counted_qty;
        const currentOnHand = Number(stock.qty_on_hand);
        const { rows: heldRows } = await client.query<{ held: number | string }>(
          `select coalesce(sum(quantity), 0)::int as held
             from inbound.stock_hold
            where tenant_id = $1 and stock_id = $2 and status = 'ACTIVE'`,
          [tenantId, line.stock_id],
        );
        const held = Number(heldRows[0]?.held ?? 0);
        const required = Number(stock.qty_allocated) + held;
        if (counted < required) {
          throw new AppError("UNPROCESSABLE", "cycle count would make available quantity negative", {
            lineId: line.id,
            itemId: line.item_id,
            available: currentOnHand - required,
            counted,
            required,
            currentQtyOnHand: currentOnHand,
          });
        }

        // The counted quantity is the absolute target. Receipts or allocations
        // since the snapshot must not be re-applied through the snapshot delta.
        const movement = counted - currentOnHand;
        await client.query(
          `update inbound.stock set qty_on_hand = $3
            where tenant_id = $1 and id = $2`,
          [tenantId, line.stock_id, counted],
        );
        if (movement !== 0) {
          await recordBatchMovement(client, {
            tenantId,
            batch: stock.batch,
            itemId: stock.item_id,
            warehouseId: stock.warehouse_id,
            quantity: movement,
            kind: "CYCLE_COUNT",
            referenceType: "cycle_count",
            referenceId: id,
          });
        }
      }
      await client.query(
        `update inbound.cycle_count set status = 'COMPLETED', completed_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const count = await this.get(tenantId, id);
    if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
    return count;
  }

  /** Cancel a non-completed count. Cancelling twice is a no-op. */
  async cancel(tenantId: string, id: string): Promise<CycleCount> {
    await withTransaction(this.db, async (client) => {
      const count = await this.lockCount(client, tenantId, id);
      if (count.status === "COMPLETED") {
        throw new AppError("CONFLICT", "a completed cycle count cannot be cancelled");
      }
      if (count.status === "CANCELLED") return;
      await client.query(
        `update inbound.cycle_count set status = 'CANCELLED' where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const count = await this.get(tenantId, id);
    if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
    return count;
  }

  private async lockCount(client: Db, tenantId: string, id: string): Promise<CycleCountRow> {
    const { rows } = await client.query<CycleCountRow>(
      `select * from inbound.cycle_count where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    const count = rows[0];
    if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
    return count;
  }

  private async loadLines(db: Db, tenantId: string, id: string): Promise<CycleCountLineRow[]> {
    const { rows } = await db.query<CycleCountLineRow>(
      `select id, stock_id, item_id, batch, expected_qty, counted_qty, difference
         from inbound.cycle_count_line
        where tenant_id = $1 and cycle_count_id = $2
        order by item_id asc, batch asc, id asc`,
      [tenantId, id],
    );
    return rows;
  }

  private async hydrate(
    tenantId: string,
    row: CycleCountRow,
    lines: CycleCountLineRow[],
  ): Promise<CycleCount> {
    const names =
      lines.length > 0
        ? await this.itemNames(tenantId, [...new Set(lines.map((line) => line.item_id))])
        : new Map<string, string>();
    return {
      ...mapSummary({
        ...row,
        line_count: lines.length,
        counted_lines: lines.filter((line) => line.counted_qty !== null).length,
      }),
      lines: lines.map((line) => mapLine(line, names.get(line.item_id) ?? line.item_id)),
    };
  }
}
