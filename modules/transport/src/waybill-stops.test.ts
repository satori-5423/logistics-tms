import { describe, expect, it } from "vitest";
import { CreateWaybillStopsInputSchema, UpdateStopStatusInputSchema, canTransition } from "./waybill-stops.ts";

describe("CreateWaybillStopsInputSchema", () => {
  it("accepts one stop", () => {
    expect(CreateWaybillStopsInputSchema.parse({ city: "Ningbo" })).toEqual({ city: "Ningbo" });
  });

  it("accepts a batch and trims fields", () => {
    const parsed = CreateWaybillStopsInputSchema.parse({
      stops: [
        { city: "  Ningbo  ", address: "  12 Port Road ", sequence: 0, plannedAt: "2026-12-11T08:00:00+08:00" },
        { city: "Wenzhou", address: "   " },
      ],
    });
    expect(parsed).toEqual({
      stops: [
        { city: "Ningbo", address: "12 Port Road", sequence: 0, plannedAt: "2026-12-11T08:00:00+08:00" },
        { city: "Wenzhou", address: "" },
      ],
    });
  });

  it("rejects empty batches, negative sequences and empty cities", () => {
    expect(CreateWaybillStopsInputSchema.safeParse({ stops: [] }).success).toBe(false);
    expect(CreateWaybillStopsInputSchema.safeParse({ city: "Ningbo", sequence: -1 }).success).toBe(false);
    expect(CreateWaybillStopsInputSchema.safeParse({ city: "Ningbo", sequence: 1.5 }).success).toBe(false);
    expect(CreateWaybillStopsInputSchema.safeParse({ city: "   " }).success).toBe(false);
  });

  it("rejects plannedAt without an offset", () => {
    expect(
      CreateWaybillStopsInputSchema.safeParse({ city: "Ningbo", plannedAt: "2026-12-11T08:00:00" }).success,
    ).toBe(false);
  });
});

describe("UpdateStopStatusInputSchema", () => {
  it("only accepts the three stop statuses", () => {
    for (const status of ["PLANNED", "ARRIVED", "DEPARTED"]) {
      expect(UpdateStopStatusInputSchema.safeParse({ status }).success).toBe(true);
    }
    expect(UpdateStopStatusInputSchema.safeParse({ status: "DELIVERED" }).success).toBe(false);
    expect(UpdateStopStatusInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("canTransition", () => {
  it("moves forward only and treats DEPARTED as terminal", () => {
    expect(canTransition("PLANNED", "ARRIVED")).toBe(true);
    expect(canTransition("ARRIVED", "DEPARTED")).toBe(true);
    expect(canTransition("PLANNED", "DEPARTED")).toBe(false);
    expect(canTransition("ARRIVED", "PLANNED")).toBe(false);
    expect(canTransition("DEPARTED", "ARRIVED")).toBe(false);
    expect(canTransition("PLANNED", "PLANNED")).toBe(false);
  });
});
