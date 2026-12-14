import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { requireAuth, requireCustomer, tenantOf } from "@logistics/module-platform";
import { CustomerStockService } from "../customer-stock.ts";

const CUSTOMER_ORDER_LIMIT = 500;

export function registerCustomerStockRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const customerStock = new CustomerStockService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );

  app.get(
    "/api/v1/customer/stock",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const orderIds =
        (await ctx.ports.orders?.listCustomerOrderIds?.(
          tenantId,
          customerId,
          CUSTOMER_ORDER_LIMIT,
        )) ?? [];
      const items = orderIds.length > 0 ? await customerStock.list(tenantId, orderIds) : [];
      return { items };
    },
  );
}
