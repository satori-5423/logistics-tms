import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { createOrderEventHandlers } from "./events.ts";
import { OrderMetricsService } from "./metrics-service.ts";
import { registerOrderRoutes } from "./routes.ts";

export const ordersModule: AppModule = {
  name: "orders",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),
  registerRoutes(app, ctx) {
    registerOrderRoutes(app, ctx);
  },

  createPorts(base, ports) {
    if (!ports.mdm) throw new Error("orders: mdm port must be created first");
    return { orders: new OrderMetricsService(base.db, ports.mdm) };
  },

  createEventHandlers(ctx) {
    return createOrderEventHandlers(ctx);
  },
};

export default ordersModule;
