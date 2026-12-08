import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { createOutboundEventHandlers } from "./events.ts";
import { registerOutboundRoutes } from "./routes.ts";
import { ShipmentService } from "./shipment-service.ts";

export const outboundModule: AppModule = {
  name: "outbound",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    return { outbound: new ShipmentService(base.db) };
  },

  registerRoutes(app, ctx) {
    registerOutboundRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    return createOutboundEventHandlers(ctx);
  },
};

export default outboundModule;
