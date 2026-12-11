import { z } from "zod";
import { IdSchema, OrderIdSchema } from "@logistics/contracts";

/**
 * Deterministic cross-dock planning between inbound arrivals and outbound
 * demand. This is pure arithmetic: nothing is persisted, no audit is written,
 * and the same request always returns the same plan.
 *
 * Outbound lines are served greedily in input order. Without a batch filter an
 * outbound line may consume any inbound batch of the same item; with a
 * non-empty batch it only consumes matching batches. One outbound line may be
 * split across several inbound lines, keeping inbound input order.
 */

const QuantitySchema = z.number().int().min(1).max(1_000_000);
const BatchSchema = z.string().trim().max(64);

export const CrossDockInboundLineSchema = z
  .object({
    itemId: IdSchema,
    quantity: QuantitySchema,
    batch: BatchSchema.optional(),
  })
  .strict();
export type CrossDockInboundLine = z.infer<typeof CrossDockInboundLineSchema>;

export const CrossDockOutboundLineSchema = z
  .object({
    orderId: OrderIdSchema,
    itemId: IdSchema,
    quantity: QuantitySchema,
    batch: BatchSchema.optional(),
  })
  .strict();
export type CrossDockOutboundLine = z.infer<typeof CrossDockOutboundLineSchema>;

export const CrossDockPlanInputSchema = z
  .object({
    inbound: z.array(CrossDockInboundLineSchema).min(1).max(500),
    outbound: z.array(CrossDockOutboundLineSchema).min(1).max(500),
  })
  .strict();
export type CrossDockPlanInput = z.infer<typeof CrossDockPlanInputSchema>;

export interface CrossDockMatch {
  orderId: string;
  itemId: string;
  /** Empty string when the matched inbound line has no batch. */
  batch: string;
  quantity: number;
}

export interface CrossDockShortfall {
  orderId: string;
  itemId: string;
  /** Requested outbound batch, or an empty string when unspecified. */
  batch: string;
  quantity: number;
}

export interface CrossDockRemainingInbound {
  itemId: string;
  /** Empty string when the inbound line has no batch. */
  batch: string;
  quantity: number;
}

export interface CrossDockPlanSummary {
  matchedQuantity: number;
  shortfallQuantity: number;
  remainingQuantity: number;
}

export interface CrossDockPlan {
  matches: CrossDockMatch[];
  shortfalls: CrossDockShortfall[];
  remainingInbound: CrossDockRemainingInbound[];
  summary: CrossDockPlanSummary;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeBatch(batch: string | undefined): string {
  return batch === undefined ? "" : batch;
}

export function planCrossDock(input: CrossDockPlanInput): CrossDockPlan {
  const inbound = input.inbound.map((line) => ({
    itemId: line.itemId,
    batch: normalizeBatch(line.batch),
    remaining: line.quantity,
  }));

  const matches: CrossDockMatch[] = [];
  const shortfalls: CrossDockShortfall[] = [];

  for (const line of input.outbound) {
    const requestedBatch = normalizeBatch(line.batch);
    let needed = line.quantity;

    for (const stock of inbound) {
      if (needed === 0) break;
      if (stock.remaining <= 0 || stock.itemId !== line.itemId) continue;
      if (requestedBatch.length > 0 && stock.batch !== requestedBatch) continue;

      const take = Math.min(needed, stock.remaining);
      matches.push({
        orderId: line.orderId,
        itemId: line.itemId,
        batch: stock.batch,
        quantity: take,
      });
      stock.remaining -= take;
      needed -= take;
    }

    if (needed > 0) {
      shortfalls.push({
        orderId: line.orderId,
        itemId: line.itemId,
        batch: requestedBatch,
        quantity: needed,
      });
    }
  }

  const remainingByKey = new Map<string, CrossDockRemainingInbound>();
  for (const stock of inbound) {
    if (stock.remaining <= 0) continue;
    const key = `${stock.itemId}\u0000${stock.batch}`;
    const existing = remainingByKey.get(key);
    if (existing) existing.quantity += stock.remaining;
    else remainingByKey.set(key, { itemId: stock.itemId, batch: stock.batch, quantity: stock.remaining });
  }
  const remainingInbound = [...remainingByKey.values()].sort(
    (left, right) => compareText(left.itemId, right.itemId) || compareText(left.batch, right.batch),
  );

  return {
    matches,
    shortfalls,
    remainingInbound,
    summary: {
      matchedQuantity: matches.reduce((sum, match) => sum + match.quantity, 0),
      shortfallQuantity: shortfalls.reduce((sum, shortfall) => sum + shortfall.quantity, 0),
      remainingQuantity: remainingInbound.reduce((sum, line) => sum + line.quantity, 0),
    },
  };
}
