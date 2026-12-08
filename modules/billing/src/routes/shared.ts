import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError, CustomerIdSchema, IdSchema } from "@logistics/contracts";
import { principalOf } from "@logistics/module-platform";
import { StatementService } from "../statement-service.ts";

const IdParams = z.object({ id: IdSchema });
export const CustomerParams = z.object({ customerId: CustomerIdSchema });

export function parseId(params: unknown): string {
  const result = IdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.id;
}

export async function recordAudit(
  ctx: ModuleContext,
  request: FastifyRequest,
  action: string,
  entity: string,
  entityId: string,
  data: unknown,
): Promise<void> {
  const principal = principalOf(request);
  await ctx.ports.audit.record({
    tenantId: principal.tenantId,
    actorUserId: principal.userId,
    action,
    entity,
    entityId,
    data,
  });
}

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

export function sendCsv(reply: FastifyReply, filename: string, csv: string): FastifyReply {
  reply.header("Content-Type", "text/csv; charset=utf-8");
  reply.header("Content-Disposition", `attachment; filename="${filename}"`);
  return reply.send(csv);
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
