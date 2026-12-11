import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import {
  CreateSerialsInputSchema,
  ListSerialsQuerySchema,
  SerialNoSchema,
  SerialService,
} from "../serials.ts";

export function registerSerialRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const serials = new SerialService(ctx.db);

  app.post(
    "/api/v1/inbound/serials",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateSerialsInputSchema, request.body);
      const items = await serials.receive(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "serial.receive",
        entity: "serial_number",
        entityId: input.stockId,
        data: { stockId: input.stockId, count: items.length },
      });
      reply.code(201);
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/serials",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListSerialsQuerySchema, request.query);
      const items = await serials.list(tenantId, query);
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/serials/:serialNo",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { serialNo: string };
      const serialNo = parseBody(SerialNoSchema, params.serialNo);
      const serial = await serials.getBySerial(tenantId, serialNo);
      if (!serial) throw new AppError("NOT_FOUND", "serial number not found");
      return serial;
    },
  );
}
