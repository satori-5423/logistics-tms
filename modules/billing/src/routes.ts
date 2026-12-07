import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { registerBudgetRoutes } from "./routes/budgets.ts";
import { registerCarrierCostRoutes } from "./routes/carrier-costs.ts";
import { registerChargeRoutes } from "./routes/charges.ts";
import { registerCostAllocationRoutes } from "./routes/cost-allocation.ts";
import { registerCustomerRoutes } from "./routes/customer.ts";
import { registerDisputeRoutes } from "./routes/disputes.ts";
import { registerDriverExpenseRoutes } from "./routes/driver-expenses.ts";
import { registerDunningRoutes } from "./routes/dunning.ts";
import { registerFxRateRoutes } from "./routes/fx-rates.ts";
import { registerInvoiceRoutes } from "./routes/invoices.ts";
import { registerMarginRoutes } from "./routes/margins.ts";
import { registerRateCardRoutes } from "./routes/rate-cards.ts";
import { registerReceivableRoutes } from "./routes/receivables.ts";
import { registerStatementScheduleRoutes } from "./routes/statement-schedules.ts";
import { registerStatementRoutes } from "./routes/statements.ts";
import { registerSurchargeRoutes } from "./routes/surcharges.ts";
import { registerTaxRoutes } from "./routes/tax.ts";

export function registerBillingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  registerChargeRoutes(app, ctx);
  registerRateCardRoutes(app, ctx);
  registerCustomerRoutes(app, ctx);
  registerReceivableRoutes(app, ctx);
  registerBudgetRoutes(app, ctx);
  registerDisputeRoutes(app, ctx);
  registerDriverExpenseRoutes(app, ctx);
  registerCostAllocationRoutes(app, ctx);
  registerDunningRoutes(app, ctx);
  registerFxRateRoutes(app, ctx);
  registerTaxRoutes(app, ctx);
  registerSurchargeRoutes(app, ctx);
  registerStatementScheduleRoutes(app, ctx);
  registerStatementRoutes(app, ctx);
  registerInvoiceRoutes(app, ctx);
  registerCarrierCostRoutes(app, ctx);
  registerMarginRoutes(app, ctx);
}
