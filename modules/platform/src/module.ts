import { fileURLToPath } from "node:url";
import type { AppModule } from "@logistics/contracts";
import { FileService } from "./file-service.ts";
import { registerFileRoutes } from "./file-routes.ts";
import { createPlatformEventHandlers } from "./events.ts";
import { registerApiRateLimitHook } from "./api-rate-limit.ts";
import { registerCustomerApiKeyRoutes } from "./customer-api-key-routes.ts";
import { registerCustomerUserRoutes } from "./customer-user-routes.ts";
import { registerDriverUserRoutes } from "./driver-user-routes.ts";
import { registerDispatchMessageRoutes } from "./dispatch-message-routes.ts";
import { registerSupportTicketRoutes } from "./support-ticket-routes.ts";
import { registerRetentionRoutes } from "./retention-routes.ts";
import { registerFeatureFlagRoutes } from "./feature-flag-routes.ts";
import { registerHealthRoutes } from "./health-routes.ts";
import { registerMetrics } from "./metrics.ts";
import { registerNotificationRoutes } from "./notification-routes.ts";
import { registerSessionRoutes } from "./session-routes.ts";
import { registerTenantQuotaRoutes } from "./tenant-quota-routes.ts";
import { registerTenantExportRoutes } from "./tenant-export-routes.ts";
import { registerTenantDeletionRoutes } from "./tenant-deletion-routes.ts";
import { registerTenantSettingsRoutes } from "./tenant-settings-routes.ts";
import { registerWebhookRoutes } from "./webhook-routes.ts";
import { AuditService, PlatformPortService, SequenceService } from "./ports.ts";
import { registerPlatformRoutes } from "./routes.ts";

export const platformModule: AppModule = {
  name: "platform",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    return {
      reference: new SequenceService(base.db),
      audit: new AuditService(base.db),
      platform: new PlatformPortService(base.db),
      files: new FileService(
        base.db,
        base.config.uploadDir ?? "var/uploads",
        base.config.maxUploadBytes ?? 10 * 1024 * 1024,
        process.env["FILE_SCAN_COMMAND"]?.trim() || null,
      ),
    };
  },

  async registerRoutes(app, ctx) {
    registerMetrics(app, ctx.db);
    registerApiRateLimitHook(app, { db: ctx.db });
    registerPlatformRoutes(app, ctx);
    registerHealthRoutes(app, ctx);
    registerTenantQuotaRoutes(app, ctx);
    registerTenantExportRoutes(app, ctx);
    registerTenantDeletionRoutes(app, ctx);
    registerTenantSettingsRoutes(app, ctx);
    registerWebhookRoutes(app, ctx);
    registerSessionRoutes(app, ctx);
    registerCustomerApiKeyRoutes(app, ctx);
    registerCustomerUserRoutes(app, ctx);
    registerDriverUserRoutes(app, ctx);
    registerDispatchMessageRoutes(app, ctx);
    registerSupportTicketRoutes(app, ctx);
    registerRetentionRoutes(app, ctx);
    registerFeatureFlagRoutes(app, ctx);
    registerNotificationRoutes(app, ctx);
    await registerFileRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    return createPlatformEventHandlers(ctx);
  },
};

export default platformModule;
