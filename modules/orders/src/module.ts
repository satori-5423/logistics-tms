import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { createOrderEventHandlers } from "./events.ts";
import { registerOrderRoutes } from "./routes.ts";

export const ordersModule: AppModule = {
  name: "orders",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),
  registerRoutes(app, ctx) {
    registerOrderRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    return createOrderEventHandlers(ctx);
  },
};

export default ordersModule;
