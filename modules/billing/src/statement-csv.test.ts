import type { InvoiceDetail, Money, StatementDetail } from "@logistics/contracts";
import { describe, expect, it } from "vitest";
import { invoiceCsv, statementCsv } from "./statement-csv.ts";

function money(amount: number, currency = "CNY"): Money {
  return { amount, currency };
}

const LINE = {
  id: "line-1",
  statementId: "statement-1",
  chargeId: "charge-1",
  orderId: "order-1",
  waybillNo: "WB-1",
  description: 'Freight, "priority"',
  amount: money(1250),
  chargeCreatedAt: "2026-12-09T10:00:00.000Z",
};

const STATEMENT: StatementDetail = {
  id: "statement-1",
  customerId: "customer-1",
  periodStart: "2026-12-01",
  periodEnd: "2026-12-31",
  status: "DRAFT",
  totalAmount: money(1250),
  chargeCount: 1,
  createdAt: "2026-12-09T10:00:00.000Z",
  lockedAt: null,
  lines: [LINE],
};

describe("statementCsv", () => {
  it("writes a header and one row per charge with escaped fields", () => {
    const csv = statementCsv(STATEMENT);
    const rows = csv.trimEnd().split("\r\n");
    expect(rows[0]).toBe(
      "statementId,customerId,periodStart,periodEnd,status,totalAmount,statementCurrency,chargeId,orderId,waybillNo,description,chargeAmount,chargeCurrency,chargeCreatedAt",
    );
    expect(rows[1]).toBe(
      'statement-1,customer-1,2026-12-01,2026-12-31,DRAFT,12.50,CNY,charge-1,order-1,WB-1,"Freight, ""priority""",12.50,CNY,2026-12-09T10:00:00.000Z',
    );
  });

  it("writes a summary row for an empty statement", () => {
    const csv = statementCsv({ ...STATEMENT, totalAmount: money(0), chargeCount: 0, lines: [] });
    const rows = csv.trimEnd().split("\r\n");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toBe("statement-1,customer-1,2026-12-01,2026-12-31,DRAFT,0.00,CNY,,,,,,,");
  });
});

describe("invoiceCsv", () => {
  it("includes the invoice number and statement metadata", () => {
    const invoice: InvoiceDetail = {
      id: "invoice-1",
      statementId: "statement-1",
      invoiceNo: "INV-2026-000001",
      customerId: "customer-1",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      status: "ISSUED",
      totalAmount: money(1250),
      issuedAt: "2026-12-09T10:00:00.000Z",
      lines: [LINE],
    };
    const rows = invoiceCsv(invoice).trimEnd().split("\r\n");
    expect(rows[0]).toContain("invoiceNo,statementId");
    expect(rows[1]).toContain("invoice-1,INV-2026-000001,statement-1,customer-1");
    expect(rows[1]).toContain('"Freight, ""priority"""');
  });
});
