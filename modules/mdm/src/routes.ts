import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { registerCustomerRoutes } from "./routes/customers.ts";
import { registerWarehouseRoutes } from "./routes/warehouses.ts";
import { registerCarrierRoutes } from "./routes/carriers.ts";
import { registerCarrierContractRoutes } from "./routes/carrier-contracts.ts";
import { registerAddressRoutes } from "./routes/addresses.ts";
import { registerFleetRoutes } from "./routes/fleet.ts";
import { registerItemRoutes } from "./routes/items.ts";
import { registerHolidayRoutes } from "./routes/holidays.ts";
import { registerChangeRequestRoutes } from "./routes/change-requests.ts";
import { registerDriverScheduleRoutes } from "./routes/driver-schedules.ts";

export function registerMdmRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  registerCustomerRoutes(app, ctx);
  registerWarehouseRoutes(app, ctx);
  registerCarrierRoutes(app, ctx);
  registerCarrierContractRoutes(app, ctx);
  registerAddressRoutes(app, ctx);
  registerFleetRoutes(app, ctx);
  registerItemRoutes(app, ctx);
  registerHolidayRoutes(app, ctx);
  registerChangeRequestRoutes(app, ctx);
  registerDriverScheduleRoutes(app, ctx);
}
