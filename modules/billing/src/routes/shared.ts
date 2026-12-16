import { z } from "zod";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError, CustomerIdSchema } from "@logistics/contracts";
import { parseId, recordAudit, sendCsv } from "@logistics/module-platform";

export { parseId, recordAudit, sendCsv };
import { StatementService } from "../statement-service.ts";

export const CustomerParams = z.object({ customerId: CustomerIdSchema });

/**
 * Staff with billing:read see the whole tenant; a bound customer is limited to
 * its own records. Unbound customers and unrelated staff roles are rejected.
 */
export function customerScope(principal: Principal): string | null {
  if (principal.customerId) return principal.customerId;
  if (principal.permissions.includes("billing:read")) return null;
  throw new AppError("FORBIDDEN", "missing permission: billing:read");
}

export function assertVisible(principal: Principal, customerId: string, entity: string): void {
  if (principal.customerId) {
    if (principal.customerId !== customerId) {
      throw new AppError("NOT_FOUND", `${entity} not found`);
    }
    return;
  }
  if (!principal.permissions.includes("billing:read")) {
    throw new AppError("FORBIDDEN", "missing permission: billing:read");
  }
}

export const CurrencySchema = z
  .string()
  .trim()
  .length(3)
  .regex(/^[A-Za-z]{3}$/, "currency must be 3 letters")
  .transform((value) => value.toUpperCase());

export const BaseCurrencyQuerySchema = z.object({
  baseCurrency: CurrencySchema.optional(),
});


export function createStatementService(ctx: ModuleContext): StatementService {
  return new StatementService(
    ctx.db,
    ctx.ports.reference,
    ctx.clock,
    async (tenantId, charge) => {
      if (charge.waybillNo) {
        const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, charge.waybillNo);
        if (waybill) {
          return {
            customerId: waybill.customerId,
            originCity: waybill.originCity,
            destinationCity: waybill.destinationCity,
            carrierId: waybill.carrierId,
            carrierName: waybill.carrierName,
          };
        }
      }
      const customerId = await ctx.ports.orders.getOrderCustomer(tenantId, charge.orderId);
      if (!customerId) return null;
      return {
        customerId,
        originCity: null,
        destinationCity: null,
        carrierId: null,
        carrierName: null,
      };
    },
    ctx.events,
  );
}
