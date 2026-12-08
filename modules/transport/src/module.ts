import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";
import { WaybillService } from "./waybill-service.ts";

export const transportModule: AppModule = {
  name: "transport",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base, ports) {
    if (!ports.reference) throw new Error("transport: reference port must be created first");
    if (!ports.mdm) throw new Error("transport: mdm port must be created first");
    return { transport: new WaybillService(base.db, ports.reference, base.events, ports.mdm) };
  },

  registerRoutes(app, ctx) {
    registerTransportRoutes(app, ctx);
  },
};

export default transportModule;
