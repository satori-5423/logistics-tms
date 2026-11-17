import type { InvoiceDetail, Money, StatementDetail } from "@logistics/contracts";
import { describe, expect, it } from "vitest";
import { csvLanguage, currencyFractionDigits, invoiceCsv, statementCsv } from "./statement-csv.ts";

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
  statementNo: "ST-2026-000001",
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

const INVOICE: InvoiceDetail = {
  id: "invoice-1",
  statementId: "statement-1",
  statementNo: "ST-2026-000001",
  invoiceNo: "INV-2026-000001",
  customerId: "customer-1",
  periodStart: "2026-12-01",
  periodEnd: "2026-12-31",
  status: "ISSUED",
  totalAmount: money(1250),
  taxAmount: money(163),
  taxRateId: "tax-1",
  taxRateName: "VAT 13%",
  issuedAt: "2026-12-09T10:00:00.000Z",
  lines: [LINE],
};

describe("csvLanguage", () => {
  it("picks the first supported language from Accept-Language", () => {
    expect(csvLanguage("zh-CN,zh;q=0.9,en;q=0.8")).toBe("zh-CN");
    expect(csvLanguage("ja-JP,ja;q=0.9")).toBe("ja");
    expect(csvLanguage("en-US,en;q=0.9")).toBe("en");
    expect(csvLanguage(undefined)).toBe("en");
  });
});

describe("currencyFractionDigits", () => {
  it("uses ISO minor units for zero/three/four decimal currencies", () => {
    expect(currencyFractionDigits("JPY")).toBe(0);
    expect(currencyFractionDigits("kwd")).toBe(3);
    expect(currencyFractionDigits("CLF")).toBe(4);
    expect(currencyFractionDigits("CNY")).toBe(2);
    expect(currencyFractionDigits("NOTACODE")).toBe(2);
  });
});

describe("statementCsv", () => {
  it("writes friendly columns, customer name, status and escaped fields", () => {
    const csv = statementCsv(STATEMENT, {
      language: "en",
      customerName: "Northwind Foods",
      statementNo: "ST-2026-000001",
    });
    const rows = csv.trimEnd().split("\r\n");
    expect(rows[0]).toBe(
      "Statement No.,Customer,Period start,Period end,Status,Total,Currency,Waybill,Description,Charge amount,Charge currency,Charge date",
    );
    expect(rows[1]).toBe(
      'ST-2026-000001,Northwind Foods,2026-12-01,2026-12-31,Draft,12.50,CNY,WB-1,"Freight, ""priority""",12.50,CNY,2026-12-09',
    );
  });

  it("writes a summary row for an empty statement", () => {
    const csv = statementCsv(
      { ...STATEMENT, totalAmount: money(0), chargeCount: 0, lines: [] },
      { customerName: "Northwind Foods", statementNo: "ST-2026-000001" },
    );
    const rows = csv.trimEnd().split("\r\n");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toBe("ST-2026-000001,Northwind Foods,2026-12-01,2026-12-31,Draft,0.00,CNY,,,,,");
  });

  it("localizes headers and status", () => {
    const csv = statementCsv(STATEMENT, {
      language: "zh-CN",
      customerName: "北方食品",
      statementNo: "ST-2026-000001",
    });
    const rows = csv.trimEnd().split("\r\n");
    expect(rows[0]).toBe("对账单编号,客户,期间开始,期间结束,状态,合计,币种,运单号,费用说明,费用金额,费用币种,费用日期");
    expect(rows[1]).toContain("草稿");
  });

  it("formats zero-decimal and three-decimal currencies by minor units", () => {
    const jpy = statementCsv(
      {
        ...STATEMENT,
        totalAmount: money(5000, "JPY"),
        lines: [{ ...LINE, amount: money(5000, "JPY") }],
      },
      { customerName: "Northwind Foods", statementNo: "ST-2026-000001" },
    );
    expect(jpy).toContain("5000,JPY");
    expect(jpy).not.toContain("50.00,JPY");

    const kwd = statementCsv(
      {
        ...STATEMENT,
        totalAmount: money(1250, "KWD"),
        lines: [{ ...LINE, amount: money(1250, "KWD") }],
      },
      { customerName: "Northwind Foods", statementNo: "ST-2026-000001" },
    );
    expect(kwd).toContain("1.250,KWD");
  });

  it("neutralizes cells that Excel could treat as formulas", () => {
    const csv = statementCsv(
      {
        ...STATEMENT,
        lines: [
          {
            ...LINE,
            waybillNo: "@SUM(1,2)",
            description: "+SUM(A1:A2)",
            amount: money(-1250),
          },
        ],
      },
      { customerName: "=Northwind", statementNo: "-DANGER" },
    );
    expect(csv).toContain("'-DANGER,'=Northwind");
    expect(csv).toContain("'@SUM(1,2)");
    expect(csv).toContain("'+SUM(A1:A2)");
    expect(csv).toContain("'-12.50,CNY");
  });
});

describe("invoiceCsv", () => {
  it("includes invoice/statement numbers and localized status", () => {
    const csv = invoiceCsv(INVOICE, {
      language: "zh-CN",
      customerName: "北方食品",
      statementNo: "ST-2026-000001",
    });
    const rows = csv.trimEnd().split("\r\n");
    expect(rows[0]).toBe("发票编号,对账单编号,客户,期间开始,期间结束,状态,合计,币种,税额,税率,运单号,费用说明,费用金额,费用币种,费用日期");
    expect(rows[1]).toContain("INV-2026-000001,ST-2026-000001,北方食品");
    expect(rows[1]).toContain("已开具");
    expect(rows[1]).toContain("1.63,VAT 13%");
    expect(rows[1]).toContain('"Freight, ""priority"""');
  });
});
