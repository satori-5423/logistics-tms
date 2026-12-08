import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateInvoiceInputSchema, IdSchema, MoneySchema } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requireAuth, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreditNoteService } from "../credit-note-service.ts";
import { FxRateService } from "../fx-rate-service.ts";
import { invoicePdf } from "../invoice-pdf.ts";
import { csvLanguage, invoiceCsv } from "../statement-csv.ts";
import { assertVisible, BaseCurrencyQuerySchema, createStatementService, customerScope, parseId, recordAudit, sendCsv } from "./shared.ts";

const InvoiceListQuery = z.object({
  customerId: IdSchema.optional(),
});

const CreditNoteInput = z.object({
  amount: MoneySchema,
  reason: z.string().trim().min(1).max(2000),
});

export function registerInvoiceRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const statements = createStatementService(ctx);
  const creditNotes = new CreditNoteService(ctx.db, ctx.ports.reference, ctx.clock);
  const fxRates = new FxRateService(ctx.db);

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
    const query = parseQuery(BaseCurrencyQuerySchema, request.query);
    const invoice = await statements.getInvoice(principal.tenantId, parseId(request.params));
    if (!invoice) throw new AppError("NOT_FOUND", "invoice not found");
    assertVisible(principal, invoice.customerId, "invoice");
    if (query.baseCurrency === undefined) return invoice;

    const asOf = invoice.issuedAt.slice(0, 10);
    const conversion = await fxRates.convertForReport(principal.tenantId, {
      from: invoice.totalAmount.currency,
      to: query.baseCurrency,
      amount: invoice.totalAmount.amount,
      asOf,
    });
    return {
      ...invoice,
      baseConversion: {
        baseCurrency: query.baseCurrency,
        amount: conversion.converted,
        rate: conversion.rate,
        effectiveDate: conversion.effectiveDate,
        asOf: conversion.asOf,
      },
    };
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
}
