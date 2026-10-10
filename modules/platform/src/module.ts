import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { AuditService, SequenceService } from "./ports.ts";
import { registerPlatformRoutes } from "./routes.ts";

export const platformModule: AppModule = {
  name: "platform",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    return {
      reference: new SequenceService(base.db),
      audit: new AuditService(base.db),
    };
  },

  registerRoutes(app, ctx) {
    registerPlatformRoutes(app, ctx);
  },
};

export default platformModule;
