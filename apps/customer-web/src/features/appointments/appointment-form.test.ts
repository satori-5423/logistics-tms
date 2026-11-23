import { describe, expect, it } from "vitest";
import {
  EMPTY_APPOINTMENT_FORM,
  appointmentInput,
  appointmentIssue,
  type AppointmentForm,
} from "./appointment-form.ts";

function form(overrides: Partial<AppointmentForm> = {}): AppointmentForm {
  return {
    warehouseId: "11111111-2222-3333-4444-555555555555",
    dockCode: "DOCK-1",
    startsAt: "2026-12-20T09:00",
    endsAt: "2026-12-20T10:00",
    carrierName: "Fast Freight",
    waybillNo: "WB-2026-000001",
    ...overrides,
  };
}

describe("appointmentIssue", () => {
  it("flags missing required fields", () => {
    expect(appointmentIssue(EMPTY_APPOINTMENT_FORM)).toBe("warehouse");
    expect(appointmentIssue(form({ warehouseId: "" }))).toBe("warehouse");
    expect(appointmentIssue(form({ dockCode: "  " }))).toBe("dock");
    expect(appointmentIssue(form({ startsAt: "" }))).toBe("start");
    expect(appointmentIssue(form({ endsAt: "" }))).toBe("end");
  });

  it("requires the start to be before the end", () => {
    expect(appointmentIssue(form({ endsAt: "2026-12-20T09:00" }))).toBe("range");
    expect(appointmentIssue(form({ startsAt: "2026-12-20T11:00" }))).toBe("range");
    expect(appointmentIssue(form())).toBeNull();
  });
});

describe("appointmentInput", () => {
  it("converts datetimes to ISO and trims optional fields", () => {
    const input = appointmentInput(form({ carrierName: "  ", dockCode: " DOCK-2 " }));
    expect(input.warehouseId).toBe("11111111-2222-3333-4444-555555555555");
    expect(input.dockCode).toBe("DOCK-2");
    expect(input.startsAt).toBe(new Date("2026-12-20T09:00").toISOString());
    expect(input.endsAt).toBe(new Date("2026-12-20T10:00").toISOString());
    expect(input.carrierName).toBeUndefined();
    expect(input.waybillNo).toBe("WB-2026-000001");
  });
});
