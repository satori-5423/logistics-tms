import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { createRouteRuntime } from "./routes/shared.ts";
import { registerOrderAttachmentRoutes } from "./routes/attachments.ts";
import { registerOrderBackorderRoutes } from "./routes/backorders.ts";
import { registerCustomerOrderRoutes } from "./routes/customer.ts";
import { registerOrderHistoryRoutes } from "./routes/history.ts";
import { registerOrderImportRoutes } from "./routes/import.ts";
import { registerOrderLifecycleRoutes } from "./routes/lifecycle.ts";
import { registerCoreOrderRoutes } from "./routes/orders.ts";
import { registerOrderTemplateRoutes } from "./routes/templates.ts";

export function registerOrderRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const runtime = createRouteRuntime(ctx);
  registerCoreOrderRoutes(app, runtime);
  registerOrderImportRoutes(app, runtime);
  registerCustomerOrderRoutes(app, runtime);
  registerOrderHistoryRoutes(app, runtime);
  registerOrderLifecycleRoutes(app, runtime);
  registerOrderTemplateRoutes(app, runtime);
  registerOrderAttachmentRoutes(app, runtime);
  registerOrderBackorderRoutes(app, runtime);
}
