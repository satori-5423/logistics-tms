import { describe, expect, it } from "vitest";
import {
  CreateLaborShiftInputSchema,
  LaborHoursQuerySchema,
  ListLaborShiftsQuerySchema,
  UpdateLaborShiftInputSchema,
} from "./labor.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    warehouseId,
    workerName: "  Alice  ",
    role: "RECEIVER",
    startedAt: "2026-12-15T09:00:00.000Z",
    endedAt: "2026-12-15T12:00:00.000Z",
    note: "  morning  ",
    ...overrides,
  };
}

describe("CreateLaborShiftInputSchema", () => {
  it("accepts and trims a shift", () => {
    const parsed = CreateLaborShiftInputSchema.parse(payload());
    expect(parsed).toMatchObject({
      warehouseId,
      workerName: "Alice",
      role: "RECEIVER",
      note: "morning",
    });
  });

  it("accepts an open shift", () => {
    expect(
      CreateLaborShiftInputSchema.parse(payload({ endedAt: undefined })).endedAt,
    ).toBeUndefined();
  });

  it("rejects an invalid range, role, note and warehouse", () => {
    expect(
      CreateLaborShiftInputSchema.safeParse(
        payload({ startedAt: "2026-12-15T12:00:00.000Z", endedAt: "2026-12-15T12:00:00.000Z" }),
      ).success,
    ).toBe(false);
    expect(CreateLaborShiftInputSchema.safeParse(payload({ role: "DRIVER" })).success).toBe(false);
    expect(CreateLaborShiftInputSchema.safeParse(payload({ note: "x".repeat(501) })).success).toBe(false);
    expect(CreateLaborShiftInputSchema.safeParse(payload({ warehouseId: "nope" })).success).toBe(false);
    expect(CreateLaborShiftInputSchema.safeParse(payload({ workerName: "  " })).success).toBe(false);
  });
});

describe("UpdateLaborShiftInputSchema", () => {
  it("accepts partial updates and clearing nullable fields", () => {
    expect(UpdateLaborShiftInputSchema.parse({ endedAt: null, note: null })).toEqual({
      endedAt: null,
      note: null,
    });
    expect(UpdateLaborShiftInputSchema.parse({ role: "PACKER" })).toEqual({ role: "PACKER" });
  });

  it("rejects an empty update and invalid role/note", () => {
    expect(UpdateLaborShiftInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateLaborShiftInputSchema.safeParse({ role: "DRIVER" }).success).toBe(false);
    expect(UpdateLaborShiftInputSchema.safeParse({ note: "x".repeat(501) }).success).toBe(false);
  });
});

describe("ListLaborShiftsQuerySchema", () => {
  it("accepts optional warehouse/from/to", () => {
    expect(ListLaborShiftsQuerySchema.parse({})).toEqual({});
    expect(
      ListLaborShiftsQuerySchema.parse({
        warehouseId,
        from: "2026-12-15T00:00:00.000Z",
        to: "2026-12-16T00:00:00.000Z",
      }),
    ).toMatchObject({ warehouseId });
  });

  it("rejects a reversed or malformed window", () => {
    expect(
      ListLaborShiftsQuerySchema.safeParse({
        from: "2026-12-16T00:00:00.000Z",
        to: "2026-12-15T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(ListLaborShiftsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("LaborHoursQuerySchema", () => {
  it("accepts a valid aggregation query", () => {
    expect(
      LaborHoursQuerySchema.parse({
        warehouseId,
        from: "2026-12-15T00:00:00.000Z",
        to: "2026-12-16T00:00:00.000Z",
        groupBy: "worker",
      }),
    ).toMatchObject({ groupBy: "worker" });
  });

  it("requires from/to/groupBy and a valid window", () => {
    expect(LaborHoursQuerySchema.safeParse({ groupBy: "worker" }).success).toBe(false);
    expect(
      LaborHoursQuerySchema.safeParse({
        from: "2026-12-15T00:00:00.000Z",
        to: "2026-12-16T00:00:00.000Z",
        groupBy: "team",
      }).success,
    ).toBe(false);
    expect(
      LaborHoursQuerySchema.safeParse({
        from: "2026-12-16T00:00:00.000Z",
        to: "2026-12-15T00:00:00.000Z",
        groupBy: "role",
      }).success,
    ).toBe(false);
  });
});
