import { describe, expect, it } from "vitest";
import {
  auditExportFilename,
  buildAuditQuery,
  emptyAuditFilters,
  hasNextAuditPage,
  normalizeAuditFilters,
  prettyJson,
  validateAuditFilters,
  type AuditFilters,
} from "./audit.ts";

function filters(overrides: Partial<AuditFilters> = {}): AuditFilters {
  return {
    action: " statement.lock ",
    entity: " statement ",
    entityId: " 5c4f4e2a-0f7c-4f6f-9a6d-2c8f0f4e1a11 ",
    actorUserId: " 8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d ",
    ...overrides,
  };
}

describe("emptyAuditFilters", () => {
  it("returns blank values", () => {
    expect(emptyAuditFilters()).toEqual({
      action: "",
      entity: "",
      entityId: "",
      actorUserId: "",
    });
  });
});

describe("normalizeAuditFilters", () => {
  it("trims every field", () => {
    expect(normalizeAuditFilters(filters())).toEqual({
      action: "statement.lock",
      entity: "statement",
      entityId: "5c4f4e2a-0f7c-4f6f-9a6d-2c8f0f4e1a11",
      actorUserId: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
    });
  });
});

describe("validateAuditFilters", () => {
  it("accepts blank and valid UUID actors", () => {
    expect(validateAuditFilters(emptyAuditFilters())).toBeNull();
    expect(validateAuditFilters(filters())).toBeNull();
  });

  it("rejects malformed actor ids", () => {
    expect(validateAuditFilters(filters({ actorUserId: "not-a-uuid" }))).toBe("actorInvalid");
    expect(validateAuditFilters(filters({ actorUserId: "8a7b6c5d4e3f4a2b9c1d0e9f8a7b6c5d" }))).toBe(
      "actorInvalid",
    );
  });
});

describe("buildAuditQuery", () => {
  it("trims values and keeps paging", () => {
    expect(buildAuditQuery(filters(), 50, 100)).toEqual({
      action: "statement.lock",
      entity: "statement",
      entityId: "5c4f4e2a-0f7c-4f6f-9a6d-2c8f0f4e1a11",
      actorUserId: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
      limit: 50,
      offset: 100,
    });
  });

  it("omits blank filters", () => {
    expect(buildAuditQuery(emptyAuditFilters(), 25, 0)).toEqual({ limit: 25, offset: 0 });
  });
});

describe("hasNextAuditPage", () => {
  it("treats a full page as potentially having another page", () => {
    expect(hasNextAuditPage(50, 50)).toBe(true);
    expect(hasNextAuditPage(0, 50)).toBe(false);
    expect(hasNextAuditPage(49, 50)).toBe(false);
  });
});

describe("prettyJson", () => {
  it("formats values for the detail panel", () => {
    expect(prettyJson({ roles: ["admin"], count: 2 })).toBe(
      '{\n  "roles": [\n    "admin"\n  ],\n  "count": 2\n}',
    );
    expect(prettyJson(undefined)).toBe("null");
  });

  it("falls back when the value cannot be serialized", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(prettyJson(circular)).toBe("[object Object]");
  });
});

describe("auditExportFilename", () => {
  it("uses the Shanghai date for both formats", () => {
    expect(auditExportFilename("csv", new Date("2026-12-09T12:00:00.000Z"))).toBe(
      "audit-2026-12-09.csv",
    );
    expect(auditExportFilename("json", new Date("2026-12-31T16:30:00.000Z"))).toBe(
      "audit-2027-01-01.json",
    );
  });
});
