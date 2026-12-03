import { describe, expect, it } from "vitest";
import type { AuditLogEntry } from "@logistics/api-client";
import { escapeCsvCell } from "@logistics/ui-kit";
import {
  auditCsv,
  auditJson,
  buildAuditExportRows,
  fetchAllAuditLogs,
  fetchAllCustomers,
} from "./export.ts";

function entry(id: string): AuditLogEntry {
  return {
    id,
    actorUserId: null,
    action: "statement.generate",
    entity: "statement",
    entityId: `statement-${id}`,
    data: { count: 1 },
    createdAt: "2026-12-09T00:00:00.000Z",
  };
}

describe("escapeCsvCell", () => {
  it("escapes formula injection, commas, quotes and newlines", () => {
    expect(escapeCsvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(escapeCsvCell("+1")).toBe("'+1");
    expect(escapeCsvCell("a,b")).toBe('"a,b"');
    expect(escapeCsvCell('a"b')).toBe('"a""b"');
    expect(escapeCsvCell("a\nb")).toBe('"a\nb"');
  });
});

describe("buildAuditExportRows and auditCsv", () => {
  it("uses localized labels and keeps JSON data", () => {
    const rows = buildAuditExportRows([entry("1")], {
      time: () => "2026-12-09",
      action: () => "Generate statement",
      entity: () => "Statement",
      entityId: () => "ST-1",
      actor: () => "System",
    });
    expect(rows[0]).toEqual({
      time: "2026-12-09",
      action: "Generate statement",
      entity: "Statement",
      entityId: "ST-1",
      actor: "System",
      data: { count: 1 },
    });
    const csv = auditCsv(rows, ["Time", "Action", "Entity", "Entity ID", "Actor", "Data"]);
    expect(csv).toContain('"{\n  ""count"": 1\n}"');
    expect(csv.startsWith("Time,Action,Entity,Entity ID,Actor,Data\r\n")).toBe(true);
  });

  it("serializes localized rows to JSON", () => {
    const rows = buildAuditExportRows([entry("1")], {
      time: () => "2026-12-09",
      action: () => "Generate statement",
      entity: () => "Statement",
      entityId: () => "ST-1",
      actor: () => "System",
    });
    expect(JSON.parse(auditJson(rows))).toEqual([
      {
        time: "2026-12-09",
        action: "Generate statement",
        entity: "Statement",
        entityId: "ST-1",
        actor: "System",
        data: { count: 1 },
      },
    ]);
  });
});

describe("fetchAllAuditLogs", () => {
  it("stops at the cap and short pages", async () => {
    const all = Array.from({ length: 450 }, (_, index) => entry(String(index)));
    const calls: Array<{ limit: number; offset: number }> = [];
    const result = await fetchAllAuditLogs(async (query) => {
      calls.push(query);
      return { items: all.slice(query.offset, query.offset + query.limit) };
    }, 5000, 200);
    expect(result).toHaveLength(450);
    expect(calls).toEqual([
      { limit: 200, offset: 0 },
      { limit: 200, offset: 200 },
      { limit: 200, offset: 400 },
    ]);
  });
});

describe("fetchAllCustomers", () => {
  it("loads every customer page", async () => {
    const all = Array.from({ length: 250 }, (_, index) => ({ id: `c-${index}`, code: `C-${index}` }));
    const pages: number[] = [];
    const result = await fetchAllCustomers(async ({ page, pageSize }) => {
      pages.push(page);
      const start = (page - 1) * pageSize;
      return { items: all.slice(start, start + pageSize), total: all.length };
    });
    expect(result).toHaveLength(250);
    expect(pages).toEqual([1, 2]);
  });
});
