import { describe, expect, it } from "vitest";
import {
  CreateDeliveryWindowInputSchema,
  LateDeliveryWindowsQuerySchema,
} from "./delivery-window.ts";

describe("CreateDeliveryWindowInputSchema", () => {
  it("accepts a window with an optional note", () => {
    const withNote = CreateDeliveryWindowInputSchema.parse({
      startsAt: "2026-12-10T08:00:00+08:00",
      endsAt: "2026-12-10T12:00:00+08:00",
      note: "  morning slot  ",
    });
    expect(withNote).toEqual({
      startsAt: "2026-12-10T08:00:00+08:00",
      endsAt: "2026-12-10T12:00:00+08:00",
      note: "morning slot",
    });

    expect(
      CreateDeliveryWindowInputSchema.parse({
        startsAt: "2026-12-10T08:00:00Z",
        endsAt: "2026-12-10T09:00:00Z",
      }).note,
    ).toBeUndefined();
  });

  it("rejects a window that does not move forward in time", () => {
    for (const endsAt of ["2026-12-10T08:00:00Z", "2026-12-10T07:00:00Z"]) {
      const result = CreateDeliveryWindowInputSchema.safeParse({
        startsAt: "2026-12-10T08:00:00Z",
        endsAt,
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["endsAt"]);
    }
  });

  it("rejects timestamps without an offset", () => {
    expect(
      CreateDeliveryWindowInputSchema.safeParse({
        startsAt: "2026-12-10T08:00:00",
        endsAt: "2026-12-10T09:00:00",
      }).success,
    ).toBe(false);
  });

  it("rejects an over-long note", () => {
    expect(
      CreateDeliveryWindowInputSchema.safeParse({
        startsAt: "2026-12-10T08:00:00Z",
        endsAt: "2026-12-10T09:00:00Z",
        note: "x".repeat(501),
      }).success,
    ).toBe(false);
  });
});

describe("LateDeliveryWindowsQuerySchema", () => {
  it("accepts an optional asOf timestamp", () => {
    expect(LateDeliveryWindowsQuerySchema.parse({})).toEqual({ asOf: undefined });
    expect(LateDeliveryWindowsQuerySchema.parse({ asOf: "2026-12-11T12:00:00+08:00" })).toEqual({
      asOf: "2026-12-11T12:00:00+08:00",
    });
    expect(LateDeliveryWindowsQuerySchema.parse({ asOf: "" })).toEqual({ asOf: undefined });
  });

  it("rejects timestamps without an offset", () => {
    expect(LateDeliveryWindowsQuerySchema.safeParse({ asOf: "2026-12-11T12:00:00" }).success).toBe(false);
  });
});
