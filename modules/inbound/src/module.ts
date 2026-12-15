import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { registerInboundRoutes } from "./routes.ts";
import { StockService } from "./stock-service.ts";

export const inboundModule: AppModule = {
  name: "inbound",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base, ports) {
    const mdm = ports.mdm;
    if (!mdm) throw new Error("inbound: mdm port must be created first");
    return { stock: new StockService(base.db, (tenantId, ids) => mdm.itemNames(tenantId, ids), base.events) };
  },

  registerRoutes(app, ctx) {
    registerInboundRoutes(app, ctx);
  },
};

export default inboundModule;
