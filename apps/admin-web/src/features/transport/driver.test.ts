import { describe, expect, it } from "vitest";
import { driverUserLabel, toDriverUserId } from "./driver.ts";

describe("toDriverUserId", () => {
  it("returns the selected driver id", () => {
    expect(toDriverUserId("user-1")).toBe("user-1");
  });

  it("returns null for an empty or blank selection", () => {
    expect(toDriverUserId("")).toBeNull();
    expect(toDriverUserId("   ")).toBeNull();
  });
});

describe("driverUserLabel", () => {
  it("shows the username and email", () => {
    expect(driverUserLabel({ id: "u1", username: "driver-one", email: "d1@example.com" })).toBe(
      "driver-one (d1@example.com)",
    );
  });
});
