import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema, ReceiveStockInputSchema } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import {
  CreateDockAppointmentInputSchema,
  DockAppointmentService,
  ListDockAppointmentsQuerySchema,
} from "./dock-appointments.ts";
import { ReceiveBySkuInputSchema } from "./receive-by-sku.ts";
import {
  AllocationPolicyQuerySchema,
  AllocationPolicyService,
  PutAllocationPolicyInputSchema,
} from "./allocation-policy-settings.ts";
import {
  CreateReplenishmentRuleInputSchema,
  ListReplenishmentRulesQuerySchema,
  ReplenishmentService,
  ReplenishmentSuggestionsQuerySchema,
  toReplenishmentRuleFilter,
  UpdateReplenishmentRuleInputSchema,
} from "./replenishment.ts";
import { StockAgingQuerySchema, StockAgingService } from "./stock-aging.ts";
import { listStockIn, releaseExpiredAllocations } from "./stock-service.ts";
import { BatchTraceParamSchema, BatchTraceService } from "./batch-traceability.ts";
import {
  CreateStockHoldInputSchema,
  ListStockHoldsQuerySchema,
  StockHoldService,
} from "./stock-holds.ts";
import {
  CreateStockAdjustmentInputSchema,
  ListStockAdjustmentsQuerySchema,
  StockAdjustmentService,
} from "./stock-adjustments.ts";
import {
  CreateReturnInputSchema,
  DisposeReturnInputSchema,
  ListReturnsQuerySchema,
  ReturnReceiptService,
} from "./returns.ts";
import {
  CreateKitInputSchema,
  KitOperationInputSchema,
  KitService,
  UpdateKitInputSchema,
} from "./kits.ts";
import {
  CreateCycleCountInputSchema,
  CycleCountService,
  ListCycleCountsQuerySchema,
  UpdateCycleCountLineInputSchema,
} from "./cycle-counts.ts";
import {
  AssignStockLocationInputSchema,
  CreateLocationInputSchema,
  ListLocationsQuerySchema,
  LocationService,
  StockListQuerySchema,
  UpdateLocationInputSchema,
} from "./locations.ts";
import {
  CreateTransferInputSchema,
  ListTransfersQuerySchema,
  TransferService,
} from "./transfers.ts";
import {
  DeleteItemZoneQuerySchema,
  ListItemZonesQuerySchema,
  PutawayService,
  PutawaySuggestionsQuerySchema,
  PutItemZoneInputSchema,
} from "./putaway.ts";
import {
  ABC_DEFAULT_DAYS,
  ABC_MAX_DAYS,
  ItemAbcQuerySchema,
  ItemAbcService,
} from "./item-abc.ts";
import { WarehouseFlowQuerySchema, WarehouseFlowService } from "./warehouse-flow.ts";
import {
  AsnService,
  CreateAsnInputSchema,
  ListAsnsQuerySchema,
  ReceiveAsnInputSchema,
} from "./asns.ts";

export function registerInboundRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const dockAppointments = new DockAppointmentService(ctx.db);
  const asns = new AsnService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));
  const allocationPolicies = new AllocationPolicyService(ctx.db);
  const replenishment = new ReplenishmentService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const stockAging = new StockAgingService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));
  const stockHolds = new StockHoldService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));
  const batchTrace = new BatchTraceService(
    ctx.db,
    (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids),
    ctx.ports.outbound,
    ctx.ports.tracking,
  );
  const stockAdjustments = new StockAdjustmentService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const returns = new ReturnReceiptService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const kits = new KitService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));
  const cycleCounts = new CycleCountService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const locations = new LocationService(ctx.db);
  const transfers = new TransferService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const putaway = new PutawayService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const itemAbc = new ItemAbcService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const warehouseFlow = new WarehouseFlowService(ctx.db);

  app.get("/api/v1/stock", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const query = parseQuery(StockListQuerySchema, request.query);
    const items = await listStockIn(
      ctx.db,
      (tenantIdValue, ids) => ctx.ports.mdm.itemNames(tenantIdValue, ids),
      tenantId,
      query.warehouseId,
      query.locationId,
    );
    return { items };
  });

  app.get(
    "/api/v1/inbound/locations",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListLocationsQuerySchema, request.query);
      const items = await locations.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/locations",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateLocationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const location = await locations.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "location.create",
        entity: "location",
        entityId: location.id,
        data: { warehouseId: location.warehouseId, code: location.code },
      });
      reply.code(201);
      return location;
    },
  );

  app.patch(
    "/api/v1/inbound/locations/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateLocationInputSchema, request.body);
      const location = await locations.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "location.update",
        entity: "location",
        entityId: location.id,
        data: { code: location.code, active: location.active },
      });
      return location;
    },
  );

  app.post(
    "/api/v1/inbound/stock/:stockId/location",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { stockId: string };
      const stockId = parseBody(IdSchema, params.stockId);
      const input = parseBody(AssignStockLocationInputSchema, request.body);
      const result = await locations.assignStock(tenantId, stockId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.location_assign",
        entity: "stock",
        entityId: result.stockId,
        data: { locationId: result.locationId },
      });
      return result;
    },
  );

  app.get(
    "/api/v1/inbound/transfers",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListTransfersQuerySchema, request.query);
      const items = await transfers.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/transfers",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateTransferInputSchema, request.body);
      for (const warehouseId of [input.fromWarehouseId, input.toWarehouseId]) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found", { warehouseId });
      }
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const transfer = await transfers.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.create",
        entity: "transfer",
        entityId: transfer.id,
        data: { reference: transfer.reference, lines: transfer.lineCount },
      });
      reply.code(201);
      return transfer;
    },
  );

  app.get(
    "/api/v1/inbound/transfers/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.get(tenantId, id);
      if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
      return transfer;
    },
  );

  app.post(
    "/api/v1/inbound/transfers/:id/dispatch",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.dispatch(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.dispatch",
        entity: "transfer",
        entityId: transfer.id,
        data: { fromWarehouseId: transfer.fromWarehouseId, toWarehouseId: transfer.toWarehouseId },
      });
      return transfer;
    },
  );

  app.post(
    "/api/v1/inbound/transfers/:id/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.receive(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.receive",
        entity: "transfer",
        entityId: transfer.id,
        data: { fromWarehouseId: transfer.fromWarehouseId, toWarehouseId: transfer.toWarehouseId },
      });
      return transfer;
    },
  );

  app.patch(
    "/api/v1/inbound/transfers/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.cancel",
        entity: "transfer",
        entityId: transfer.id,
      });
      return transfer;
    },
  );

  app.get(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListItemZonesQuerySchema, request.query);
      const items = await putaway.listZones(tenantId, query);
      return { items };
    },
  );

  app.put(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const input = parseBody(PutItemZoneInputSchema, request.body);
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const rule = await putaway.putZone(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "item_zone.put",
        entity: "item_zone_rule",
        entityId: rule.itemId,
        data: { zone: rule.zone },
      });
      return rule;
    },
  );

  app.delete(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(DeleteItemZoneQuerySchema, request.query);
      await putaway.deleteZone(tenantId, query.itemId);
      await ctx.ports.audit.record({
        tenantId,
        action: "item_zone.delete",
        entity: "item_zone_rule",
        entityId: query.itemId,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/inbound/putaway/suggestions",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(PutawaySuggestionsQuerySchema, request.query);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, query.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, query.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const items = await putaway.suggestions(
        tenantId,
        query.warehouseId,
        query.itemId,
        Number(query.quantity),
      );
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/item-abc",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ItemAbcQuerySchema, request.query);
      const days = query.days === undefined ? ABC_DEFAULT_DAYS : Number(query.days);
      if (days > ABC_MAX_DAYS) {
        throw new AppError("VALIDATION_FAILED", `days must be between 1 and ${ABC_MAX_DAYS}`);
      }
      const items = await itemAbc.report(tenantId, query.warehouseId, days);
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/warehouse-flow",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(WarehouseFlowQuerySchema, request.query);
      return warehouseFlow.report(tenantId, query);
    },
  );

  app.get(
    "/api/v1/inbound/stock-aging",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(StockAgingQuerySchema, request.query);
      const asOf = query.asOf ? new Date(query.asOf) : ctx.clock.now();
      return stockAging.report(tenantId, {
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        asOf,
      });
    },
  );

  app.post(
    "/api/v1/inbound/allocations/release-expired",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const released = await releaseExpiredAllocations(ctx.db, tenantId);
      await ctx.ports.audit.record({
        tenantId,
        action: "allocation.release_expired",
        entity: "allocation",
        data: released,
      });
      return released;
    },
  );

  app.get(
    "/api/v1/inbound/traceability/:batch",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = parseBody(BatchTraceParamSchema, request.params);
      const trace = await batchTrace.trace(tenantId, params.batch);
      if (!trace) throw new AppError("NOT_FOUND", "batch not found");
      return trace;
    },
  );

  app.get(
    "/api/v1/inbound/stock-holds",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListStockHoldsQuerySchema, request.query);
      const items = await stockHolds.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/stock/:stockId/holds",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const params = request.params as { stockId: string };
      const stockId = parseBody(IdSchema, params.stockId);
      const input = parseBody(CreateStockHoldInputSchema, request.body);
      const hold = await stockHolds.create(tenantId, stockId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_hold.create",
        entity: "stock_hold",
        entityId: hold.id,
        data: { stockId: hold.stockId, quantity: hold.quantity, reason: hold.reason },
      });
      reply.code(201);
      return hold;
    },
  );

  app.post(
    "/api/v1/inbound/stock-holds/:id/release",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const hold = await stockHolds.release(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_hold.release",
        entity: "stock_hold",
        entityId: hold.id,
      });
      return hold;
    },
  );

  app.get(
    "/api/v1/inbound/stock-adjustments",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListStockAdjustmentsQuerySchema, request.query);
      const items = await stockAdjustments.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const input = parseBody(CreateStockAdjustmentInputSchema, request.body);
      const adjustment = await stockAdjustments.create(tenantId, input, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.create",
        entity: "stock_adjustment",
        entityId: adjustment.id,
        data: { stockId: adjustment.stockId, delta: adjustment.delta, reason: adjustment.reason },
      });
      reply.code(201);
      return adjustment;
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments/:id/approve",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const adjustment = await stockAdjustments.approve(tenantId, id, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.approve",
        entity: "stock_adjustment",
        entityId: adjustment.id,
        data: { stockId: adjustment.stockId, delta: adjustment.delta },
      });
      return adjustment;
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments/:id/reject",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const adjustment = await stockAdjustments.reject(tenantId, id, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.reject",
        entity: "stock_adjustment",
        entityId: adjustment.id,
      });
      return adjustment;
    },
  );

  app.get(
    "/api/v1/inbound/returns",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListReturnsQuerySchema, request.query);
      const items = await returns.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/returns",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateReturnInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const receipt = await returns.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "return_receipt.create",
        entity: "return_receipt",
        entityId: receipt.id,
        data: { returnNo: receipt.returnNo, lineCount: receipt.lineCount },
      });
      reply.code(201);
      return receipt;
    },
  );

  app.get(
    "/api/v1/inbound/returns/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const receipt = await returns.get(tenantId, id);
      if (!receipt) throw new AppError("NOT_FOUND", "return receipt not found");
      return receipt;
    },
  );

  app.post(
    "/api/v1/inbound/returns/:id/dispose",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(DisposeReturnInputSchema, request.body);
      const receipt = await returns.dispose(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "return_receipt.dispose",
        entity: "return_receipt",
        entityId: receipt.id,
        data: { lines: input.lines.length },
      });
      return receipt;
    },
  );

  app.get(
    "/api/v1/inbound/kits",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const items = await kits.list(tenantId);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/kits",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateKitInputSchema, request.body);
      const kitItem = await ctx.ports.mdm.getItem(tenantId, input.kitItemId);
      if (!kitItem) throw new AppError("NOT_FOUND", "kit item not found");
      for (const component of input.components) {
        const item = await ctx.ports.mdm.getItem(tenantId, component.itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId: component.itemId });
      }
      const kit = await kits.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.create",
        entity: "kit",
        entityId: kit.id,
        data: { kitItemId: kit.kitItemId, components: kit.components.length },
      });
      reply.code(201);
      return kit;
    },
  );

  app.patch(
    "/api/v1/inbound/kits/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateKitInputSchema, request.body);
      for (const component of input.components) {
        const item = await ctx.ports.mdm.getItem(tenantId, component.itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId: component.itemId });
      }
      const kit = await kits.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.update",
        entity: "kit",
        entityId: kit.id,
        data: { components: kit.components.length },
      });
      return kit;
    },
  );

  app.post(
    "/api/v1/inbound/kits/:id/assemble",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(KitOperationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const result = await kits.assemble(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.assemble",
        entity: "kit",
        entityId: result.kit.id,
        data: { warehouseId: input.warehouseId, quantity: input.quantity },
      });
      return result;
    },
  );

  app.post(
    "/api/v1/inbound/kits/:id/disassemble",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(KitOperationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const result = await kits.disassemble(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.disassemble",
        entity: "kit",
        entityId: result.kit.id,
        data: { warehouseId: input.warehouseId, quantity: input.quantity },
      });
      return result;
    },
  );

  app.get(
    "/api/v1/inbound/cycle-counts",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListCycleCountsQuerySchema, request.query);
      const items = await cycleCounts.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCycleCountInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const count = await cycleCounts.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.create",
        entity: "cycle_count",
        entityId: count.id,
        data: { warehouseId: count.warehouseId, lines: count.lineCount },
      });
      reply.code(201);
      return count;
    },
  );

  app.get(
    "/api/v1/inbound/cycle-counts/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.get(tenantId, id);
      if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
      return count;
    },
  );

  app.patch(
    "/api/v1/inbound/cycle-counts/:id/lines/:lineId",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string; lineId: string };
      const id = parseBody(IdSchema, params.id);
      const lineId = parseBody(IdSchema, params.lineId);
      const input = parseBody(UpdateCycleCountLineInputSchema, request.body);
      const count = await cycleCounts.updateLine(tenantId, id, lineId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.count",
        entity: "cycle_count",
        entityId: count.id,
        data: { lineId, countedQuantity: input.countedQuantity },
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/submit",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.submit(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.submit",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/approve",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.approve(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.approve",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.cancel",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );

  app.post(
    "/api/v1/stock/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(ReceiveStockInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const stock = await ctx.ports.stock.receiveStock({
        tenantId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        quantity: input.quantity,
        ...(input.batch ? { batch: input.batch } : {}),
        ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
      });
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.receive",
        entity: "stock",
        entityId: stock.id,
        data: { quantity: input.quantity },
      });
      reply.code(201);
      return stock;
    },
  );

  app.post(
    "/api/v1/inbound/receive-by-sku",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(ReceiveBySkuInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItemBySku(tenantId, input.sku);
      if (!item) throw new AppError("NOT_FOUND", "item not found for sku", { sku: input.sku });
      const stock = await ctx.ports.stock.receiveStock({
        tenantId,
        warehouseId: input.warehouseId,
        itemId: item.id,
        quantity: input.quantity,
        ...(input.batch ? { batch: input.batch } : {}),
        ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
      });
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.receive_by_sku",
        entity: "stock",
        entityId: stock.id,
        data: { sku: item.sku, quantity: input.quantity },
      });
      reply.code(201);
      return stock;
    },
  );

  app.get(
    "/api/v1/inbound/allocation-policy",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(AllocationPolicyQuerySchema, request.query);
      return allocationPolicies.resolve(tenantId, query.warehouseId);
    },
  );

  app.put(
    "/api/v1/inbound/allocation-policy",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const input = parseBody(PutAllocationPolicyInputSchema, request.body);
      if (input.warehouseId) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      }
      const policy = await allocationPolicies.set(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "allocation_policy.set",
        entity: "allocation_policy",
        ...(policy.warehouseId ? { entityId: policy.warehouseId } : {}),
        data: { warehouseId: policy.warehouseId, strategy: policy.strategy },
      });
      return policy;
    },
  );

  app.get(
    "/api/v1/inbound/replenishment-rules",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListReplenishmentRulesQuerySchema, request.query);
      const items = await replenishment.list(tenantId, toReplenishmentRuleFilter(query));
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/replenishment-rules",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateReplenishmentRuleInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const rule = await replenishment.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.create",
        entity: "replenishment_rule",
        entityId: rule.id,
        data: { warehouseId: rule.warehouseId, itemId: rule.itemId, minQty: rule.minQty, maxQty: rule.maxQty },
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/inbound/replenishment-rules/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateReplenishmentRuleInputSchema, request.body);
      const rule = await replenishment.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.update",
        entity: "replenishment_rule",
        entityId: rule.id,
        data: { minQty: rule.minQty, maxQty: rule.maxQty, active: rule.active },
      });
      return rule;
    },
  );

  app.patch(
    "/api/v1/inbound/replenishment-rules/:id/archive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const rule = await replenishment.archive(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.archive",
        entity: "replenishment_rule",
        entityId: rule.id,
      });
      return rule;
    },
  );

  app.get(
    "/api/v1/inbound/replenishment/suggestions",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ReplenishmentSuggestionsQuerySchema, request.query);
      const items = await replenishment.suggestions(tenantId, query.warehouseId);
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/asns",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListAsnsQuerySchema, request.query);
      const items = await asns.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/asns",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateAsnInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const asn = await asns.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.create",
        entity: "asn",
        entityId: asn.id,
        data: { asnNo: asn.asnNo, lineCount: asn.lineCount },
      });
      reply.code(201);
      return asn;
    },
  );

  app.get(
    "/api/v1/inbound/asns/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const asn = await asns.get(tenantId, id);
      if (!asn) throw new AppError("NOT_FOUND", "asn not found");
      return asn;
    },
  );

  app.post(
    "/api/v1/inbound/asns/:id/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(ReceiveAsnInputSchema, request.body);
      const asn = await asns.receive(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.receive",
        entity: "asn",
        entityId: asn.id,
        data: { lines: input.lines.length },
      });
      return asn;
    },
  );

  app.patch(
    "/api/v1/inbound/asns/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const asn = await asns.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.cancel",
        entity: "asn",
        entityId: asn.id,
      });
      return asn;
    },
  );

  app.get(
    "/api/v1/inbound/dock-appointments",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListDockAppointmentsQuerySchema, request.query);
      const items = await dockAppointments.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/dock-appointments",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateDockAppointmentInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const appointment = await dockAppointments.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.create",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: {
          warehouseId: appointment.warehouseId,
          dockCode: appointment.dockCode,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
        },
      });
      reply.code(201);
      return appointment;
    },
  );

  app.patch(
    "/api/v1/inbound/dock-appointments/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const appointment = await dockAppointments.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.cancel",
        entity: "dock_appointment",
        entityId: appointment.id,
      });
      return appointment;
    },
  );

  app.get(
    "/api/v1/customer/appointments",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const query = parseQuery(ListDockAppointmentsQuerySchema, request.query);
      const items = await dockAppointments.list(tenantId, { ...query, customerId });
      return { items };
    },
  );

  app.post(
    "/api/v1/customer/appointments",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CreateDockAppointmentInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.waybillNo) {
        const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, input.waybillNo);
        if (!waybill || waybill.customerId !== customerId) {
          throw new AppError("NOT_FOUND", "waybill not found");
        }
      }
      const appointment = await dockAppointments.create(tenantId, { ...input, customerId });
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.customer_create",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: {
          customerId,
          warehouseId: appointment.warehouseId,
          dockCode: appointment.dockCode,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
        },
      });
      reply.code(201);
      return appointment;
    },
  );

  app.patch(
    "/api/v1/customer/appointments/:id/cancel",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const appointment = await dockAppointments.cancelForCustomer(tenantId, customerId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "dock_appointment.customer_cancel",
        entity: "dock_appointment",
        entityId: appointment.id,
        data: { customerId },
      });
      return appointment;
    },
  );
}
