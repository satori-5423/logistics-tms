import { describe, expect, it } from "vitest";
import {
  CreatePickupProofInputSchema,
  PICKUP_CODE_TTL_MINUTES,
  generatePickupCode,
  pickupCodeExpiry,
} from "./pickup-proof.ts";

describe("generatePickupCode", () => {
  it("always formats six digits with leading zeros", () => {
    expect(generatePickupCode(() => 0)).toBe("000000");
    expect(generatePickupCode(() => 42)).toBe("000042");
    expect(generatePickupCode(() => 123456)).toBe("123456");
    expect(generatePickupCode(() => 999999)).toBe("999999");
  });

  it("rejects generators outside the six digit range", () => {
    for (const value of [-1, 1.5, 1_000_000]) {
      expect(() => generatePickupCode(() => value)).toThrow(/integer in/);
    }
  });
});

describe("pickupCodeExpiry", () => {
  it("adds the configured ttl", () => {
    const now = new Date("2026-12-12T00:00:00.000Z");
    expect(pickupCodeExpiry(now).toISOString()).toBe(
      new Date(now.getTime() + PICKUP_CODE_TTL_MINUTES * 60_000).toISOString(),
    );
    expect(PICKUP_CODE_TTL_MINUTES).toBe(30);
  });
});

describe("CreatePickupProofInputSchema", () => {
  it("accepts a six digit code with optional fields", () => {
    expect(CreatePickupProofInputSchema.parse({ code: " 123456 " })).toEqual({ code: "123456" });
    expect(
      CreatePickupProofInputSchema.parse({
        code: "000042",
        photoFileId: "11111111-1111-4111-8111-111111111111",
        receivedBy: "  Li Wei  ",
      }),
    ).toEqual({
      code: "000042",
      photoFileId: "11111111-1111-4111-8111-111111111111",
      receivedBy: "Li Wei",
    });
  });

  it("rejects non six digit codes", () => {
    for (const code of ["12345", "1234567", "12345a", "", "12 345"]) {
      expect(CreatePickupProofInputSchema.safeParse({ code }).success).toBe(false);
    }
  });

  it("rejects a malformed photo id and an over-long receiver", () => {
    expect(CreatePickupProofInputSchema.safeParse({ code: "123456", photoFileId: "nope" }).success).toBe(false);
    expect(
      CreatePickupProofInputSchema.safeParse({ code: "123456", receivedBy: "x".repeat(121) }).success,
    ).toBe(false);
  });
});
