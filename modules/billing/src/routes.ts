import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext, Principal } from "@logistics/contracts";
import {
  AppError,
  CreateCarrierCostInputSchema,
  CreateInvoiceInputSchema,
  CreateOrderInputSchema,
  CreateRateCardInputSchema,
  CreateRateRuleInputSchema,
  CreateStatementInputSchema,
  CustomerIdSchema,
  DateOnlySchema,
  IdSchema,
  MarginQuerySchema,
  MoneySchema,
  OrderIdSchema,
  QuoteFreightInputSchema,
  StatementStatusSchema,
  UpdateRateCardInputSchema,
  UpdateRateRuleInputSchema,
} from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import type { BillingService } from "./billing-service.ts";
import { AgingService } from "./aging-service.ts";
import { BudgetService } from "./budget-service.ts";
import { ChargePreviewService } from "./charge-preview-service.ts";
import { CarrierReconciliationService } from "./carrier-reconciliation-service.ts";
import { CarrierSettlementService } from "./carrier-settlement-service.ts";
import { CostAllocationService } from "./cost-allocation-service.ts";
import { CreditNoteService } from "./credit-note-service.ts";
import { DisputeService } from "./dispute-service.ts";
import { DunningService } from "./dunning-service.ts";
import { IndexRateService } from "./index-rate-service.ts";
import { CarrierCostService, MarginService } from "./margin-service.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { invoiceCsv, csvLanguage, statementCsv } from "./statement-csv.ts";
import { invoicePdf } from "./invoice-pdf.ts";
import { quotePdf } from "./quote-pdf.ts";
import { StatementService } from "./statement-service.ts";
import { StatementScheduleService } from "./statement-schedule-service.ts";
import { SurchargeService } from "./surcharge-service.ts";
import { TaxService } from "./tax-service.ts";

const IdParams = z.object({ id: IdSchema });
const CustomerParams = z.object({ customerId: CustomerIdSchema });

const StatementListQuery = z.object({
  customerId: IdSchema.optional(),
  status: StatementStatusSchema.optional(),
});

const StatementScheduleInput = z.object({
  customerId: IdSchema.nullable().optional(),
  cadence: z.enum(["WEEKLY", "MONTHLY"]),
  nextRunOn: DateOnlySchema,
  active: z.boolean().optional(),
});

const StatementScheduleUpdate = StatementScheduleInput.partial();

const GenerateDueQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

const InvoiceListQuery = z.object({
  customerId: IdSchema.optional(),
});

const CarrierCostQuery = z.object({
  periodStart: DateOnlySchema.optional(),
  periodEnd: DateOnlySchema.optional(),
  customerId: CustomerIdSchema.optional(),
  waybillNo: z.string().max(64).optional(),
});

const SettlementStatusSchema = z.enum(["PENDING", "APPROVED", "PAID", "DISPUTED"]);

const SettlementListQuery = z.object({
  status: SettlementStatusSchema.optional(),
  carrierId: IdSchema.optional(),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const SettlementUpdateInput = z.object({
  status: SettlementStatusSchema,
  paymentReference: z.string().trim().max(200).nullable().optional(),
});

const PreviewInput = z.union([
  z.object({ orderId: OrderIdSchema }),
  CreateOrderInputSchema,
]);

const CustomerOrderPreviewInput = CreateOrderInputSchema.omit({ customerId: true });

const AgingQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

const ReconciliationQuery = z.object({
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  carrierId: IdSchema.optional(),
});

const BudgetInput = z.object({
  periodFrom: DateOnlySchema,
  periodTo: DateOnlySchema,
  currency: z.string().length(3),
  amount: z.number().int().nonnegative(),
  note: z.string().max(2000).nullable().optional(),
});

const BudgetUpdate = BudgetInput.partial();

const BudgetVarianceQuery = z.object({
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
});

const DisputeStatusSchema = z.enum(["OPEN", "UNDER_REVIEW", "ACCEPTED", "REJECTED"]);

const DisputeListQuery = z.object({
  status: DisputeStatusSchema.optional(),
  invoiceId: IdSchema.optional(),
});

const DisputeInput = z.object({
  invoiceId: IdSchema,
  chargeId: IdSchema.nullable().optional(),
  reason: z.string().trim().min(1).max(2000),
});

const DisputeUpdate = z.object({
  status: DisputeStatusSchema.optional(),
  resolutionNote: z.string().trim().max(2000).nullable().optional(),
});

const CostAllocationRuleInput = z.object({
  name: z.string().trim().min(1).max(120),
  basis: z.enum(["WEIGHT", "VOLUME", "PIECE"]),
});

const AllocationLine = z.object({
  id: z.string().trim().min(1).max(120),
  weightKg: z.number().finite().nonnegative(),
  volumeM3: z.number().finite().nonnegative(),
  pieces: z.number().int().nonnegative(),
});

const CostAllocationPreviewInput = z.object({
  ruleId: IdSchema,
  totalAmount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  rows: z
    .array(AllocationLine)
    .min(1)
    .max(1000)
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "row ids must be unique",
    ),
});

const DunningActionSchema = z.enum(["NOTE", "EMAIL", "CALL"]);

const DunningPolicyInput = z.object({
  name: z.string().trim().min(1).max(120),
  daysOverdue: z.number().int().nonnegative(),
  action: DunningActionSchema,
});

const DunningPolicyUpdate = DunningPolicyInput.partial().extend({
  active: z.boolean().optional(),
});

const DunningDueQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

const TaxRateInput = z.object({
  name: z.string().trim().min(1).max(120),
  country: z.string().trim().max(60).nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  rateBp: z.number().int().min(0).max(10000),
  inclusive: z.boolean(),
  effectiveFrom: DateOnlySchema,
  effectiveTo: DateOnlySchema.nullable().optional(),
});

const TaxRateUpdate = TaxRateInput.partial().extend({
  active: z.boolean().optional(),
});

const TaxPreviewInput = z.object({
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  taxRateId: IdSchema.optional(),
  country: z.string().trim().min(1).max(60).optional(),
  region: z.string().trim().min(1).max(120).optional(),
  asOf: DateOnlySchema.optional(),
});

const CreditNoteInput = z.object({
  amount: MoneySchema,
  reason: z.string().trim().min(1).max(2000),
});

const SurchargeRuleInput = z
  .object({
    customerId: CustomerIdSchema.nullable().optional(),
    originCity: z.string().max(120).nullable().optional(),
    destinationCity: z.string().max(120).nullable().optional(),
    kind: z.enum(["FIXED", "PERCENT"]).optional(),
    amount: MoneySchema.refine((value) => value.amount > 0, {
      message: "amount must be positive",
    }).optional(),
    percentBp: z.number().int().min(1).max(10000).optional(),
    indexName: z.string().trim().min(1).max(120).nullable().optional(),
    validFrom: DateOnlySchema.nullable().optional(),
    validTo: DateOnlySchema.nullable().optional(),
    note: z.string().trim().min(1).max(500),
  })
  .superRefine((value, ctx) => {
    const kind = value.kind ?? "FIXED";
    if (kind === "FIXED") {
      if (!value.amount) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "amount is required for FIXED rules",
        });
      }
      if (value.percentBp !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["percentBp"],
          message: "FIXED rules do not accept percentBp",
        });
      }
      if (value.indexName) {
        ctx.addIssue({
          code: "custom",
          path: ["indexName"],
          message: "FIXED rules do not accept indexName",
        });
      }
      return;
    }

    if (value.amount !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "PERCENT rules do not accept amount",
      });
    }
    if (value.indexName) {
      if (value.percentBp !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["percentBp"],
          message: "PERCENT rules use either percentBp or indexName, not both",
        });
      }
    } else if (value.percentBp === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["percentBp"],
        message: "PERCENT rules require percentBp or indexName",
      });
    }
  });

const IndexRateInput = z.object({
  name: z.string().trim().min(1).max(120),
  period: DateOnlySchema,
  percentBp: z.number().int().min(1).max(10000),
});

function parseId(params: unknown): string {
  const result = IdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.id;
}

async function recordAudit(
  ctx: ModuleContext,
  request: FastifyRequest,
  action: string,
  entity: string,
  entityId: string,
  data: unknown,
): Promise<void> {
  const principal = principalOf(request);
  await ctx.ports.audit.record({
    tenantId: principal.tenantId,
    actorUserId: principal.userId,
    action,
    entity,
    entityId,
    data,
  });
}

/**
 * Staff with billing:read see the whole tenant; a bound customer is limited to
 * its own records. Unbound customers and unrelated staff roles are rejected.
 */
function customerScope(principal: Principal): string | null {
  if (principal.customerId) return principal.customerId;
  if (principal.permissions.includes("billing:read")) return null;
  throw new AppError("FORBIDDEN", "missing permission: billing:read");
}

function assertVisible(principal: Principal, customerId: string, entity: string): void {
  if (principal.customerId) {
    if (principal.customerId !== customerId) {
      throw new AppError("NOT_FOUND", `${entity} not found`);
    }
    return;
  }
  if (!principal.permissions.includes("billing:read")) {
    throw new AppError("FORBIDDEN", "missing permission: billing:read");
  }
}

function sendCsv(reply: FastifyReply, filename: string, csv: string): FastifyReply {
  reply.header("Content-Type", "text/csv; charset=utf-8");
  reply.header("Content-Disposition", `attachment; filename="${filename}"`);
  return reply.send(csv);
}

export function registerBillingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const rates = new RateService(new RateRepository(ctx.db));
  const statements = new StatementService(
    ctx.db,
    ctx.ports.reference,
    ctx.clock,
    async (tenantId, charge) => {
      if (charge.waybillNo) {
        const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, charge.waybillNo);
        if (waybill) {
          return {
            customerId: waybill.customerId,
            originCity: waybill.originCity,
            destinationCity: waybill.destinationCity,
            carrierId: waybill.carrierId,
            carrierName: waybill.carrierName,
          };
        }
      }
      const customerId = await ctx.ports.orders.getOrderCustomer(tenantId, charge.orderId);
      if (!customerId) return null;
      return {
        customerId,
        originCity: null,
        destinationCity: null,
        carrierId: null,
        carrierName: null,
      };
    },
    ctx.events,
  );
  const schedules = new StatementScheduleService(ctx.db, statements);
  const previews = new ChargePreviewService(
    rates,
    ctx.ports.orders,
    ctx.ports.transport,
    ctx.ports.outbound,
    ctx.ports.mdm,
    ctx.clock,
  );
  const carrierCosts = new CarrierCostService(ctx.db);
  const settlements = new CarrierSettlementService(ctx.db);
  const margin = new MarginService(ctx.db);
  const aging = new AgingService(ctx.db);
  const creditNotes = new CreditNoteService(ctx.db, ctx.ports.reference, ctx.clock);
  const surcharges = new SurchargeService(ctx.db);
  const indexRates = new IndexRateService(ctx.db);
  const reconciliation = new CarrierReconciliationService(ctx.db);
  const budgets = new BudgetService(ctx.db);
  const disputes = new DisputeService(ctx.db);
  const costAllocation = new CostAllocationService(ctx.db);
  const dunning = new DunningService(ctx.db);
  const taxes = new TaxService(ctx.db);

  app.get("/api/v1/charges", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const service = ctx.ports.billing as BillingService;

    if (principal.customerId) {
      const items = await service.listForCustomer(principal.tenantId, principal.customerId);
      return { items };
    }

    if (!principal.permissions.includes("billing:read")) {
      throw new AppError("FORBIDDEN", "missing permission: billing:read");
    }
    const items = await service.list(principal.tenantId);
    return { items };
  });

  app.get(
    "/api/v1/rate-cards",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await rates.listCards(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/rate-cards",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateRateCardInputSchema, request.body);
      const card = await rates.createCard(tenantId, input);
      await recordAudit(ctx, request, "rate_card.create", "rate_card", card.id, {
        fields: Object.keys(input),
      });
      reply.code(201);
      return card;
    },
  );

  app.patch(
    "/api/v1/rate-cards/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateRateCardInputSchema, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const card = await rates.updateCard(tenantId, id, input);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.update", "rate_card", id, {
        fields: Object.keys(input),
      });
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/versions",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const id = parseId(request.params);
      const card = await rates.createVersion(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.version", "rate_card", card.id, {
        sourceId: id,
      });
      reply.code(201);
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/submit",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.submitCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.submit", "rate_card", id, {
        status: "PENDING_APPROVAL",
      });
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/approve",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.approveCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.approve", "rate_card", id, {
        status: "APPROVED",
      });
      return card;
    },
  );

  app.post(
    "/api/v1/rate-cards/:id/activate",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const card = await rates.activateCard(tenantOf(request), id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      await recordAudit(ctx, request, "rate_card.activate", "rate_card", id, {
        status: "ACTIVE",
      });
      return card;
    },
  );

  app.get(
    "/api/v1/rate-cards/:id/rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const card = await rates.getCard(tenantId, id);
      if (!card) throw new AppError("NOT_FOUND", "rate card not found");
      const items = await rates.listRules(tenantId, id);
      return { items };
    },
  );

  app.post(
    "/api/v1/rate-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateRateRuleInputSchema, request.body);
      const rule = await rates.createRule(tenantId, input);
      await recordAudit(ctx, request, "rate_rule.create", "rate_rule", rule.id, {
        rateCardId: rule.rateCardId,
        basis: rule.basis,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/rate-rules/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateRateRuleInputSchema, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const rule = await rates.updateRule(tenantId, id, input);
      if (!rule) throw new AppError("NOT_FOUND", "rate rule not found");
      await recordAudit(ctx, request, "rate_rule.update", "rate_rule", id, {
        fields: Object.keys(input),
      });
      return rule;
    },
  );

  app.post(
    "/api/v1/charges/quote",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(QuoteFreightInputSchema, request.body);
      const quote = await rates.quote(
        tenantOf(request),
        input,
        ctx.clock.now().toISOString().slice(0, 10),
      );
      if (!quote) throw new AppError("UNPROCESSABLE", "no matching rate rule");
      return quote;
    },
  );

  app.post(
    "/api/v1/charges/preview",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const body = parseBody(PreviewInput, request.body);
      if ("orderId" in body) {
        return previews.previewByOrder(tenantId, body.orderId);
      }
      return previews.previewDraft(tenantId, body);
    },
  );

  app.post(
    "/api/v1/customer/orders/preview",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CustomerOrderPreviewInput, request.body);
      return previews.previewDraft(tenantId, { ...input, customerId });
    },
  );

  app.post(
    "/api/v1/customer/quotes/pdf",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CustomerOrderPreviewInput, request.body);
      const quote = await previews.previewDraft(tenantId, { ...input, customerId });
      const customer = await ctx.ports.mdm.getCustomer(tenantId, customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");

      const generatedAt = ctx.clock.now();
      const validUntil = new Date(generatedAt.getTime() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const pdf = await quotePdf({
        quote,
        customerName: customer.name,
        generatedAt: generatedAt.toISOString(),
        validUntil,
      });
      reply.header("Content-Type", "application/pdf");
      reply.header(
        "Content-Disposition",
        `attachment; filename="freight-quote-${generatedAt.toISOString().slice(0, 10)}.pdf"`,
      );
      return reply.send(Buffer.from(pdf));
    },
  );

  app.get(
    "/api/v1/billing/aging",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(AgingQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return aging.report(tenantOf(request), asOf);
    },
  );

  app.get(
    "/api/v1/billing/customers/:customerId/outstanding",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const params = CustomerParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid path parameters", params.error.issues);
      }
      const items = await (ctx.ports.billing as BillingService).customerOutstanding(
        tenantOf(request),
        params.data.customerId,
      );
      return { items };
    },
  );

  app.get(
    "/api/v1/billing/carrier-reconciliation",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(ReconciliationQuery, request.query);
      return reconciliation.report(tenantOf(request), query);
    },
  );

  app.get(
    "/api/v1/billing/budget-vs-actual",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(BudgetVarianceQuery, request.query);
      return budgets.variance(tenantOf(request), query.from ?? null, query.to ?? null);
    },
  );

  app.get(
    "/api/v1/billing/budgets",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await budgets.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/budgets",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(BudgetInput, request.body);
      const budget = await budgets.create(tenantOf(request), input);
      await recordAudit(ctx, request, "budget.create", "budget", budget.id, {
        periodFrom: budget.periodFrom,
        periodTo: budget.periodTo,
        currency: budget.currency,
      });
      reply.code(201);
      return budget;
    },
  );

  app.patch(
    "/api/v1/billing/budgets/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(BudgetUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const budget = await budgets.update(tenantOf(request), id, input);
      if (!budget) throw new AppError("NOT_FOUND", "budget not found");
      await recordAudit(ctx, request, "budget.update", "budget", id, {
        fields: Object.keys(input),
      });
      return budget;
    },
  );

  app.delete(
    "/api/v1/billing/budgets/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const deleted = await budgets.delete(tenantOf(request), id);
      if (!deleted) throw new AppError("NOT_FOUND", "budget not found");
      await recordAudit(ctx, request, "budget.delete", "budget", id, {});
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/billing/disputes",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(DisputeListQuery, request.query);
      const items = await disputes.list(tenantOf(request), query);
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/disputes",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(DisputeInput, request.body);
      const dispute = await disputes.create(tenantOf(request), input);
      await recordAudit(ctx, request, "dispute.create", "dispute", dispute.id, {
        invoiceId: dispute.invoiceId,
        chargeId: dispute.chargeId,
      });
      reply.code(201);
      return dispute;
    },
  );

  app.patch(
    "/api/v1/billing/disputes/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(DisputeUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const dispute = await disputes.update(tenantOf(request), id, input);
      if (!dispute) throw new AppError("NOT_FOUND", "dispute not found");
      await recordAudit(ctx, request, "dispute.update", "dispute", id, {
        fields: Object.keys(input),
        status: dispute.status,
      });
      return dispute;
    },
  );

  app.get(
    "/api/v1/billing/cost-allocation-rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await costAllocation.listRules(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/cost-allocation-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(CostAllocationRuleInput, request.body);
      const rule = await costAllocation.createRule(tenantOf(request), input);
      await recordAudit(ctx, request, "cost_allocation_rule.create", "cost_allocation_rule", rule.id, {
        name: rule.name,
        basis: rule.basis,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/billing/cost-allocation-rules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rule = await costAllocation.archiveRule(tenantOf(request), id);
      if (!rule) throw new AppError("NOT_FOUND", "cost allocation rule not found");
      await recordAudit(ctx, request, "cost_allocation_rule.archive", "cost_allocation_rule", id, {});
      return rule;
    },
  );

  app.post(
    "/api/v1/billing/cost-allocation/preview",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(CostAllocationPreviewInput, request.body);
      return costAllocation.preview(tenantOf(request), input);
    },
  );

  app.get(
    "/api/v1/billing/dunning-policies",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await dunning.listPolicies(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/dunning-policies",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(DunningPolicyInput, request.body);
      const policy = await dunning.createPolicy(tenantOf(request), input);
      await recordAudit(ctx, request, "dunning_policy.create", "dunning_policy", policy.id, {
        name: policy.name,
        daysOverdue: policy.daysOverdue,
        action: policy.action,
      });
      reply.code(201);
      return policy;
    },
  );

  app.patch(
    "/api/v1/billing/dunning-policies/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(DunningPolicyUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const policy = await dunning.updatePolicy(tenantOf(request), id, input);
      if (!policy) throw new AppError("NOT_FOUND", "dunning policy not found");
      await recordAudit(ctx, request, "dunning_policy.update", "dunning_policy", id, {
        fields: Object.keys(input),
      });
      return policy;
    },
  );

  app.patch(
    "/api/v1/billing/dunning-policies/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const policy = await dunning.archivePolicy(tenantOf(request), id);
      if (!policy) throw new AppError("NOT_FOUND", "dunning policy not found");
      await recordAudit(ctx, request, "dunning_policy.archive", "dunning_policy", id, {});
      return policy;
    },
  );

  app.get(
    "/api/v1/billing/dunning/due",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(DunningDueQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return dunning.due(tenantOf(request), asOf);
    },
  );

  app.get(
    "/api/v1/billing/tax-rates",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await taxes.listRates(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/tax-rates",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(TaxRateInput, request.body);
      const rate = await taxes.createRate(tenantOf(request), input);
      await recordAudit(ctx, request, "tax_rate.create", "tax_rate", rate.id, {
        name: rate.name,
        rateBp: rate.rateBp,
        inclusive: rate.inclusive,
      });
      reply.code(201);
      return rate;
    },
  );

  app.patch(
    "/api/v1/billing/tax-rates/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const input = parseBody(TaxRateUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      const rate = await taxes.updateRate(tenantOf(request), id, input);
      if (!rate) throw new AppError("NOT_FOUND", "tax rate not found");
      await recordAudit(ctx, request, "tax_rate.update", "tax_rate", id, {
        fields: Object.keys(input),
      });
      return rate;
    },
  );

  app.patch(
    "/api/v1/billing/tax-rates/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rate = await taxes.archiveRate(tenantOf(request), id);
      if (!rate) throw new AppError("NOT_FOUND", "tax rate not found");
      await recordAudit(ctx, request, "tax_rate.archive", "tax_rate", id, {});
      return rate;
    },
  );

  app.post(
    "/api/v1/billing/tax/preview",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const input = parseBody(TaxPreviewInput, request.body);
      const asOf = input.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return taxes.preview(tenantOf(request), { ...input, asOf });
    },
  );

  app.get(
    "/api/v1/billing/index-rates",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await indexRates.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/index-rates",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(IndexRateInput, request.body);
      const rate = await indexRates.create(tenantOf(request), input);
      await recordAudit(ctx, request, "index_rate.create", "index_rate", rate.id, {
        name: rate.name,
        period: rate.period,
        percentBp: rate.percentBp,
      });
      reply.code(201);
      return rate;
    },
  );

  app.get(
    "/api/v1/billing/surcharge-rules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await surcharges.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/surcharge-rules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(SurchargeRuleInput, request.body);
      const rule = await surcharges.create(tenantOf(request), input);
      await recordAudit(ctx, request, "surcharge_rule.create", "surcharge_rule", rule.id, {
        customerId: rule.customerId,
        kind: rule.kind,
        amount: rule.amount,
        percentBp: rule.percentBp,
        indexName: rule.indexName,
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/billing/surcharge-rules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const rule = await surcharges.archive(tenantOf(request), id);
      if (!rule) throw new AppError("NOT_FOUND", "surcharge rule not found");
      await recordAudit(ctx, request, "surcharge_rule.archive", "surcharge_rule", id, {
        active: false,
      });
      return rule;
    },
  );

  app.get(
    "/api/v1/billing/statement-schedules",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await schedules.list(tenantOf(request));
      return { items };
    },
  );

  app.post(
    "/api/v1/billing/statement-schedules",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(StatementScheduleInput, request.body);
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const schedule = await schedules.create(tenantId, input);
      await recordAudit(ctx, request, "statement_schedule.create", "statement_schedule", schedule.id, {
        customerId: schedule.customerId,
        cadence: schedule.cadence,
        nextRunOn: schedule.nextRunOn,
      });
      reply.code(201);
      return schedule;
    },
  );

  app.patch(
    "/api/v1/billing/statement-schedules/:id",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(StatementScheduleUpdate, request.body);
      if (Object.keys(input).length === 0) {
        throw new AppError("VALIDATION_FAILED", "no fields to update");
      }
      if (typeof input.customerId === "string") {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      const schedule = await schedules.update(tenantId, id, input);
      if (!schedule) throw new AppError("NOT_FOUND", "statement schedule not found");
      await recordAudit(ctx, request, "statement_schedule.update", "statement_schedule", id, {
        fields: Object.keys(input),
      });
      return schedule;
    },
  );

  app.patch(
    "/api/v1/billing/statement-schedules/:id/archive",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const id = parseId(request.params);
      const schedule = await schedules.archive(tenantOf(request), id);
      if (!schedule) throw new AppError("NOT_FOUND", "statement schedule not found");
      await recordAudit(ctx, request, "statement_schedule.archive", "statement_schedule", id, {});
      return schedule;
    },
  );

  app.post(
    "/api/v1/billing/statement-schedules/generate-due",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const query = parseQuery(GenerateDueQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      const report = await schedules.generateDue(tenantOf(request), asOf);
      await recordAudit(ctx, request, "statement_schedule.generate", "statement_schedule", tenantOf(request), {
        asOf: report.asOf,
        generated: report.generated,
        skipped: report.skipped,
      });
      return report;
    },
  );

  app.get("/api/v1/statements", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const query = parseQuery(StatementListQuery, request.query);
    const items = await statements.list(principal.tenantId, {
      customerId: scope ?? query.customerId,
      status: query.status,
    });
    return { items };
  });

  app.post(
    "/api/v1/statements",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateStatementInputSchema, request.body);
      const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");

      const statement = await statements.generate(tenantId, input);
      await recordAudit(ctx, request, "statement.generate", "statement", statement.id, {
        customerId: statement.customerId,
        periodStart: statement.periodStart,
        periodEnd: statement.periodEnd,
        chargeCount: statement.chargeCount,
      });
      reply.code(201);
      return statement;
    },
  );

  app.get("/api/v1/statements/:id", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const statement = await statements.get(principal.tenantId, parseId(request.params));
    if (!statement) throw new AppError("NOT_FOUND", "statement not found");
    assertVisible(principal, statement.customerId, "statement");
    return statement;
  });

  app.post(
    "/api/v1/statements/:id/lock",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const statement = await statements.lock(tenantId, id);
      if (!statement) throw new AppError("NOT_FOUND", "statement not found");
      await recordAudit(ctx, request, "statement.lock", "statement", statement.id, {
        customerId: statement.customerId,
      });
      return statement;
    },
  );

  app.get(
    "/api/v1/statements/:id/export",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const statement = await statements.get(principal.tenantId, id);
      if (!statement) throw new AppError("NOT_FOUND", "statement not found");
      assertVisible(principal, statement.customerId, "statement");

      const names = await ctx.ports.mdm.customerNames(principal.tenantId, [statement.customerId]);
      const statementNo = await statements.statementNumber(principal.tenantId, id);
      if (!statementNo) throw new AppError("INTERNAL", "statement number missing");
      const csv = statementCsv(statement, {
        language: csvLanguage(request.headers["accept-language"] as string | undefined),
        customerName: names.get(statement.customerId) ?? "",
        statementNo,
      });
      return sendCsv(reply, `${statementNo}.csv`, csv);
    },
  );

  app.post(
    "/api/v1/invoices",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(CreateInvoiceInputSchema, request.body);
      const invoice = await statements.createInvoice(tenantOf(request), input.statementId);
      await recordAudit(ctx, request, "invoice.issue", "invoice", invoice.id, {
        statementId: invoice.statementId,
        invoiceNo: invoice.invoiceNo,
      });
      reply.code(201);
      return invoice;
    },
  );

  app.get("/api/v1/invoices", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const scope = customerScope(principal);
    const query = parseQuery(InvoiceListQuery, request.query);
    const items = await statements.listInvoices(principal.tenantId, scope ?? query.customerId);
    return { items };
  });

  app.get("/api/v1/invoices/:id", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const invoice = await statements.getInvoice(principal.tenantId, parseId(request.params));
    if (!invoice) throw new AppError("NOT_FOUND", "invoice not found");
    assertVisible(principal, invoice.customerId, "invoice");
    return invoice;
  });

  app.get(
    "/api/v1/invoices/:id/export",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const invoice = await statements.getInvoice(principal.tenantId, id);
      if (!invoice) throw new AppError("NOT_FOUND", "invoice not found");
      assertVisible(principal, invoice.customerId, "invoice");

      const names = await ctx.ports.mdm.customerNames(principal.tenantId, [invoice.customerId]);
      const statementNo = await statements.invoiceStatementNumber(principal.tenantId, id);
      if (!statementNo) throw new AppError("INTERNAL", "statement number missing");
      const csv = invoiceCsv(invoice, {
        language: csvLanguage(request.headers["accept-language"] as string | undefined),
        customerName: names.get(invoice.customerId) ?? "",
        statementNo,
      });
      return sendCsv(reply, `${invoice.invoiceNo}.csv`, csv);
    },
  );

  app.get(
    "/api/v1/invoices/:id/pdf",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const invoice = await statements.getInvoice(principal.tenantId, id);
      if (!invoice) throw new AppError("NOT_FOUND", "invoice not found");
      assertVisible(principal, invoice.customerId, "invoice");

      const names = await ctx.ports.mdm.customerNames(principal.tenantId, [invoice.customerId]);
      const pdf = await invoicePdf(invoice, names.get(invoice.customerId) ?? "");
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="${invoice.invoiceNo}.pdf"`);
      return reply.send(Buffer.from(pdf));
    },
  );

  app.post(
    "/api/v1/invoices/:id/credit-notes",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const invoiceId = parseId(request.params);
      const input = parseBody(CreditNoteInput, request.body);
      const note = await creditNotes.create(tenantId, invoiceId, input);
      await recordAudit(ctx, request, "credit_note.create", "credit_note", note.id, {
        invoiceId,
        creditNo: note.creditNo,
        amount: note.amount,
      });
      reply.code(201);
      return note;
    },
  );

  app.get(
    "/api/v1/invoices/:id/credit-notes",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const items = await creditNotes.list(tenantOf(request), parseId(request.params));
      return { items };
    },
  );

  app.post(
    "/api/v1/carrier-costs",
    { preHandler: [requirePermission("billing:write")] },
    async (request, reply) => {
      const input = parseBody(CreateCarrierCostInputSchema, request.body);
      const cost = await carrierCosts.create(tenantOf(request), input);
      await recordAudit(ctx, request, "carrier_cost.create", "carrier_cost", cost.id, {
        orderId: cost.orderId,
        amount: cost.amount,
      });
      reply.code(201);
      return cost;
    },
  );

  app.get(
    "/api/v1/carrier-costs",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(CarrierCostQuery, request.query);
      const items = await carrierCosts.list(tenantOf(request), query);
      return { items };
    },
  );

  app.get(
    "/api/v1/carrier-costs/settlements",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(SettlementListQuery, request.query);
      const items = await settlements.list(tenantOf(request), query);
      return { items };
    },
  );

  app.patch(
    "/api/v1/carrier-costs/:id/settlement",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const principal = principalOf(request);
      const id = parseId(request.params);
      const input = parseBody(SettlementUpdateInput, request.body);
      const settlement = await settlements.update(
        principal.tenantId,
        id,
        principal.userId,
        input,
      );
      if (!settlement) throw new AppError("NOT_FOUND", "carrier cost not found");
      await recordAudit(ctx, request, "carrier_cost.settlement.update", "carrier_cost", id, {
        status: settlement.status,
        paymentReference: settlement.paymentReference,
      });
      return settlement;
    },
  );

  app.get(
    "/api/v1/margins",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(MarginQuerySchema, request.query);
      return margin.report(tenantOf(request), query);
    },
  );

  app.post(
    "/api/v1/margins/rebuild",
    { preHandler: [requirePermission("billing:write")] },
    async (request) => {
      const rebuilt = await margin.rebuild(tenantOf(request));
      await recordAudit(ctx, request, "margin.rebuild", "margin", tenantOf(request), { rebuilt });
      return { rebuilt };
    },
  );
}
