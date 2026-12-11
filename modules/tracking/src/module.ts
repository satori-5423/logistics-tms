import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { registerTrackingRoutes } from "./routes.ts";
import { TrackingService } from "./tracking-service.ts";

export const trackingModule: AppModule = {
  name: "tracking",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base, ports) {
    if (!ports.transport) throw new Error("tracking: transport port must be created first");
    return { tracking: new TrackingService(base.db, ports.transport, base.events, base.clock) };
  },

  registerRoutes(app, ctx) {
    registerTrackingRoutes(app, ctx);
  },
};

export default trackingModule;
