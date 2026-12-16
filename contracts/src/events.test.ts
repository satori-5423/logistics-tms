import { describe, expect, it } from "vitest";
import { EVENT_NAMES, EventPayloads } from "./events.ts";

describe("domain event contracts", () => {
  it("declares a payload schema for every event name", () => {
    expect(Object.keys(EventPayloads).sort()).toEqual([...EVENT_NAMES].sort());
    for (const name of EVENT_NAMES) {
      expect(typeof EventPayloads[name].safeParse).toBe("function");
    }
  });

  it("validates stock.received payloads", () => {
    const schema = EventPayloads["stock.received"];
    expect(
      schema.parse({
        warehouseId: "11111111-1111-4111-8111-111111111111",
        itemId: "22222222-2222-4222-8222-222222222222",
        quantity: 5,
      }),
    ).toMatchObject({ quantity: 5 });
    expect(
      schema.safeParse({
        warehouseId: "11111111-1111-4111-8111-111111111111",
        itemId: "22222222-2222-4222-8222-222222222222",
        quantity: 0,
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        warehouseId: "not-a-uuid",
        itemId: "22222222-2222-4222-8222-222222222222",
        quantity: 1,
      }).success,
    ).toBe(false);
  });
});
