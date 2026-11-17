import { describe, expect, it } from "vitest";
import { operationsCsv, summaryCsv } from "./report-csv.ts";

const summaryRow = {
  key: "c1",
  label: 'Acme, "North"',
  orderCount: 2,
  deliveredCount: 1,
  cancelledCount: 0,
  revenueAmount: 1250,
  currency: "CNY",
};

const operationRow = {
  key: "w1",
  label: "=Shanghai DC",
  orderCount: 3,
  shippedCount: 2,
  deliveredCount: 1,
  cancelledCount: 0,
  avgShipHours: 1.5,
  avgDeliveryHours: null,
};

describe("report CSV", () => {
  it("writes summary headers and escapes labels", () => {
    const csv = summaryCsv([summaryRow]);
    expect(csv.split("\r\n")[0]).toBe(
      "key,label,orderCount,deliveredCount,cancelledCount,revenueAmount,currency",
    );
    expect(csv).toContain('c1,"Acme, ""North"""');
  });

  it("writes operations rows and blank nullable hours", () => {
    const csv = operationsCsv([operationRow]);
    expect(csv).toContain("'=Shanghai DC");
    expect(csv.split("\r\n")[1]?.endsWith(",1.5,")).toBe(true);
  });

  it("returns a header-only CSV for no rows", () => {
    expect(summaryCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
    expect(operationsCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
  });
});
