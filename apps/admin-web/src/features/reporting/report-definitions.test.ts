import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { ReportingDefinition } from "@logistics/contracts";
import {
  applyDefinitionSource,
  defaultGroupByFor,
  definitionDraftFrom,
  emptyDefinitionDraft,
  groupByOptionsFor,
  isDefinitionConflict,
  toCreateDefinitionInput,
  validateDefinitionDraft,
} from "./report-definitions.ts";

describe("definition groupBy options", () => {
  it("derives groupBy options and defaults per source", () => {
    expect(groupByOptionsFor("summary")).toEqual(["customer", "route", "day"]);
    expect(groupByOptionsFor("operations")).toEqual(["warehouse", "customer", "day"]);
    expect(groupByOptionsFor("kpi")).toEqual(["warehouse", "customer", "day"]);
    expect(defaultGroupByFor("summary")).toBe("customer");
    expect(defaultGroupByFor("operations")).toBe("warehouse");
    expect(defaultGroupByFor("kpi")).toBe("warehouse");
  });

  it("resets groupBy to the source default when the source changes", () => {
    const initial = { ...emptyDefinitionDraft(), source: "summary" as const, groupBy: "route" as const };
    expect(applyDefinitionSource(initial, "operations")).toMatchObject({
      source: "operations",
      groupBy: "warehouse",
    });
    expect(applyDefinitionSource(initial, "kpi")).toMatchObject({
      source: "kpi",
      groupBy: "warehouse",
    });
    expect(applyDefinitionSource(initial, "summary")).toMatchObject({
      source: "summary",
      groupBy: "customer",
    });
  });
});

describe("definition drafts", () => {
  it("validates name and description limits", () => {
    expect(validateDefinitionDraft(emptyDefinitionDraft())).toBe("nameRequired");
    expect(
      validateDefinitionDraft({ ...emptyDefinitionDraft(), name: "x".repeat(101) }),
    ).toBe("nameTooLong");
    expect(
      validateDefinitionDraft({
        ...emptyDefinitionDraft(),
        name: "Daily report",
        description: "x".repeat(501),
      }),
    ).toBe("descriptionTooLong");
    expect(
      validateDefinitionDraft({
        ...emptyDefinitionDraft(),
        name: "Daily report",
        description: "Daily summary",
      }),
    ).toBeNull();
  });

  it("builds a trimmed create payload", () => {
    const payload = toCreateDefinitionInput({
      name: "  Daily report  ",
      description: "  Daily summary  ",
      source: "operations",
      groupBy: "warehouse",
    });
    expect(payload).toEqual({
      name: "Daily report",
      description: "Daily summary",
      source: "operations",
      groupBy: "warehouse",
    });
    expect(
      toCreateDefinitionInput({
        name: "No note",
        description: "   ",
        source: "kpi",
        groupBy: "day",
      }),
    ).toMatchObject({ description: null });
  });

  it("restores an existing definition and detects name conflicts", () => {
    const definition: ReportingDefinition = {
      id: "d1",
      name: "Daily report",
      description: "Daily summary",
      source: "operations",
      groupBy: "warehouse",
      createdBy: "u1",
      createdAt: "2026-12-15T00:00:00.000Z",
      updatedAt: "2026-12-15T00:00:00.000Z",
    };
    expect(definitionDraftFrom(definition)).toEqual({
      name: "Daily report",
      description: "Daily summary",
      source: "operations",
      groupBy: "warehouse",
    });
    expect(
      isDefinitionConflict(new ApiError(409, { error: { code: "CONFLICT", message: "dup" } })),
    ).toBe(true);
    expect(isDefinitionConflict(new Error("dup"))).toBe(false);
  });
});
