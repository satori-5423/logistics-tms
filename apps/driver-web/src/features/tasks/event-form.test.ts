import { describe, expect, it } from "vitest";
import {
  eventFormProblem,
  eventInput,
  initialEventForm,
  localDateTimeValue,
} from "./event-form.ts";

describe("localDateTimeValue", () => {
  it("formats local date and time for a datetime-local input", () => {
    expect(localDateTimeValue(new Date(2026, 11, 13, 8, 5))).toBe("2026-12-13T08:05");
  });
});

describe("eventFormProblem", () => {
  it("requires a valid occurrence time", () => {
    const form = initialEventForm(new Date(2026, 11, 13, 8, 5));
    expect(eventFormProblem({ ...form, occurredAt: "" })).toBe("occurredAt");
    expect(eventFormProblem({ ...form, occurredAt: "not-a-date" })).toBe("occurredAt");
    expect(eventFormProblem(form)).toBeNull();
  });

  it("limits location and note lengths", () => {
    const form = initialEventForm();
    expect(eventFormProblem({ ...form, location: "a".repeat(201) })).toBe("location");
    expect(eventFormProblem({ ...form, note: "a".repeat(1001) })).toBe("note");
  });
});

describe("eventInput", () => {
  it("trims optional fields and converts the timestamp to ISO", () => {
    const input = eventInput({
      status: "DELIVERED",
      location: "  Shanghai  ",
      note: "  ",
      occurredAt: "2026-12-13T08:05",
    });
    expect(input).toEqual({
      status: "DELIVERED",
      location: "Shanghai",
      note: undefined,
      occurredAt: new Date("2026-12-13T08:05").toISOString(),
    });
  });
});
