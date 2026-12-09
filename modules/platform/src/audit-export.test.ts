import { describe, expect, it } from "vitest";
import { auditCsv, type AuditExportItem } from "./audit-export.ts";

const base: AuditExportItem = {
  id: "00000000-0000-4000-8000-000000000001",
  actorUserId: null,
  action: "stock.receive",
  entity: "stock",
  entityId: null,
  data: null,
  createdAt: "2026-12-09T00:00:00.000Z",
};

describe("auditCsv", () => {
  it("renders a header and empty nullable cells", () => {
    const csv = auditCsv([base]);
    expect(csv.split("\r\n")[0]).toBe("id,createdAt,actorUserId,action,entity,entityId,data");
    expect(csv).toContain(
      "00000000-0000-4000-8000-000000000001,2026-12-09T00:00:00.000Z,,stock.receive,stock,,",
    );
  });

  it("escapes commas, quotes and line breaks", () => {
    const csv = auditCsv([{ ...base, entity: 'Customer, "Quoted"\nNext' }]);
    expect(csv).toContain('"Customer, ""Quoted""\nNext"');
  });

  it("prefixes spreadsheet formulas before quoting", () => {
    const csv = auditCsv([
      { ...base, action: "=SUM(1,2)" },
      { ...base, action: "+cmd" },
      { ...base, action: "-cmd" },
      { ...base, action: "@cmd" },
    ]);
    expect(csv).toContain("\"'=SUM(1,2)\"");
    expect(csv).toContain("'+cmd");
    expect(csv).toContain("'-cmd");
    expect(csv).toContain("'@cmd");
  });

  it("serializes JSON data in one column", () => {
    const csv = auditCsv([{ ...base, data: { roles: ["admin"] } }]);
    expect(csv).toContain('"{""roles"":[""admin""]}"');
  });
});
