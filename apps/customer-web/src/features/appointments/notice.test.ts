import { describe, expect, it } from "vitest";
import { appointmentCreatedToast } from "./notice.ts";

describe("appointmentCreatedToast", () => {
  it("uses a success toast with the localized message", () => {
    expect(appointmentCreatedToast("Appointment booked.")).toEqual({
      message: "Appointment booked.",
      severity: "success",
    });
  });
});
