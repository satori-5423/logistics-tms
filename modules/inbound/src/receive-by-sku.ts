import { z } from "zod";
import { DateOnlySchema } from "@logistics/contracts";

/**
 * Payload for scanning a SKU into stock. The SKU is resolved to an item id via
 * `MdmPort.getItemBySku`; incoming stock then uses the same `StockPort.receiveStock`
 * path as receiving by item id.
 */
export const ReceiveBySkuInputSchema = z.object({
  warehouseId: z.string().uuid(),
  sku: z.string().trim().min(1).max(64),
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});

export type ReceiveBySkuInput = z.infer<typeof ReceiveBySkuInputSchema>;
