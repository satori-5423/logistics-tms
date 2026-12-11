import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { registerStockRoutes } from "./routes/stock.ts";
import { registerLocationRoutes } from "./routes/locations.ts";
import { registerTransferRoutes } from "./routes/transfers.ts";
import { registerPutawayRoutes } from "./routes/putaway.ts";
import { registerReportRoutes } from "./routes/reports.ts";
import { registerStockHoldRoutes } from "./routes/stock-holds.ts";
import { registerStockAdjustmentRoutes } from "./routes/stock-adjustments.ts";
import { registerReturnRoutes } from "./routes/returns.ts";
import { registerKitRoutes } from "./routes/kits.ts";
import { registerCycleCountRoutes } from "./routes/cycle-counts.ts";
import { registerAllocationPolicyRoutes } from "./routes/allocation-policy.ts";
import { registerReplenishmentRoutes } from "./routes/replenishment.ts";
import { registerAsnRoutes } from "./routes/asns.ts";
import { registerDockAppointmentRoutes } from "./routes/dock-appointments.ts";
import { registerLaborRoutes } from "./routes/labor.ts";
import { registerScanRoutes } from "./routes/scan.ts";
import { registerSerialRoutes } from "./routes/serials.ts";

export function registerInboundRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  registerStockRoutes(app, ctx);
  registerLocationRoutes(app, ctx);
  registerTransferRoutes(app, ctx);
  registerPutawayRoutes(app, ctx);
  registerReportRoutes(app, ctx);
  registerStockHoldRoutes(app, ctx);
  registerStockAdjustmentRoutes(app, ctx);
  registerReturnRoutes(app, ctx);
  registerKitRoutes(app, ctx);
  registerCycleCountRoutes(app, ctx);
  registerAllocationPolicyRoutes(app, ctx);
  registerReplenishmentRoutes(app, ctx);
  registerAsnRoutes(app, ctx);
  registerDockAppointmentRoutes(app, ctx);
  registerLaborRoutes(app, ctx);
  registerScanRoutes(app, ctx);
  registerSerialRoutes(app, ctx);
}
