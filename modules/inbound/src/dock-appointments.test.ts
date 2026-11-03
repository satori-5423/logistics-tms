import { describe, expect, it } from "vitest";
import {
  CreateDockAppointmentInputSchema,
  DockAppointmentStatusSchema,
  ListDockAppointmentsQuerySchema,
} from "./dock-appointments.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    warehouseId,
    dockCode: "  D1  ",
    startsAt: "2026-12-10T09:00:00.000Z",
    endsAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

describe("CreateDockAppointmentInputSchema", () => {
  it("accepts a valid slot and trims the dock code", () => {
    const parsed = CreateDockAppointmentInputSchema.parse(
      payload({ carrierName: " Carrier A ", waybillNo: " WB-1 " }),
    );
    expect(parsed).toMatchObject({
      warehouseId,
      dockCode: "D1",
      carrierName: "Carrier A",
      waybillNo: "WB-1",
    });
  });

  it("accepts timestamps with an offset", () => {
    const parsed = CreateDockAppointmentInputSchema.parse(
      payload({ startsAt: "2026-12-10T17:00:00+08:00", endsAt: "2026-12-10T18:00:00+08:00" }),
    );
    expect(parsed.startsAt).toBe("2026-12-10T17:00:00+08:00");
  });

  it("rejects an empty range and a reversed range", () => {
    expect(CreateDockAppointmentInputSchema.safeParse(
      payload({ endsAt: "2026-12-10T09:00:00.000Z" }),
    ).success).toBe(false);
    expect(CreateDockAppointmentInputSchema.safeParse(
      payload({ startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-10T09:00:00.000Z" }),
    ).success).toBe(false);
  });

  it("rejects missing fields and a malformed warehouse id", () => {
    expect(CreateDockAppointmentInputSchema.safeParse(payload({ dockCode: "" })).success).toBe(false);
    expect(CreateDockAppointmentInputSchema.safeParse(payload({ warehouseId: "not-a-uuid" })).success).toBe(false);
    expect(CreateDockAppointmentInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("ListDockAppointmentsQuerySchema", () => {
  it("accepts an empty filter and optional fields", () => {
    expect(ListDockAppointmentsQuerySchema.parse({})).toEqual({});
    const parsed = ListDockAppointmentsQuerySchema.parse({
      warehouseId,
      from: "2026-12-10T09:00:00.000Z",
      to: "2026-12-10T10:00:00.000Z",
    });
    expect(parsed.warehouseId).toBe(warehouseId);
  });

  it("rejects a reversed window", () => {
    expect(ListDockAppointmentsQuerySchema.safeParse({
      from: "2026-12-10T10:00:00.000Z",
      to: "2026-12-10T09:00:00.000Z",
    }).success).toBe(false);
  });
});

describe("DockAppointmentStatusSchema", () => {
  it("only allows booked and cancelled", () => {
    expect(DockAppointmentStatusSchema.safeParse("BOOKED").success).toBe(true);
    expect(DockAppointmentStatusSchema.safeParse("CANCELLED").success).toBe(true);
    expect(DockAppointmentStatusSchema.safeParse("PENDING").success).toBe(false);
  });
});
