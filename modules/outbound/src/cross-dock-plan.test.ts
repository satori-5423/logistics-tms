import { describe, expect, it } from "vitest";
import {
  CrossDockPlanInputSchema,
  planCrossDock,
  type CrossDockInboundLine,
  type CrossDockOutboundLine,
  type CrossDockPlan,
  type CrossDockPlanInput,
} from "./cross-dock-plan.ts";

const itemA = "11111111-1111-4111-8111-111111111111";
const itemB = "22222222-2222-4222-8222-222222222222";
const order1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const order2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const order3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function inboundLine(overrides: Partial<CrossDockInboundLine> = {}): CrossDockInboundLine {
  return { itemId: itemA, quantity: 1, ...overrides };
}

function outboundLine(overrides: Partial<CrossDockOutboundLine> = {}): CrossDockOutboundLine {
  return { orderId: order1, itemId: itemA, quantity: 1, ...overrides };
}

function plan(inbound: CrossDockInboundLine[], outbound: CrossDockOutboundLine[]): CrossDockPlan {
  return planCrossDock({ inbound, outbound });
}

describe("CrossDockPlanInputSchema", () => {
  it("accepts 1..500 lines and trims batches", () => {
    const parsed = CrossDockPlanInputSchema.parse({
      inbound: [{ itemId: itemA, quantity: 1, batch: " B1 " }],
      outbound: [{ orderId: order1, itemId: itemA, quantity: 1 }],
    });
    expect(parsed.inbound[0]?.batch).toBe("B1");

    const maxInbound = Array.from({ length: 500 }, (_, index) =>
      inboundLine({ quantity: index === 0 ? 1_000_000 : 1 }),
    );
    const maxOutbound = Array.from({ length: 500 }, (_, index) =>
      outboundLine({ orderId: index === 0 ? order1 : order2, quantity: 1 }),
    );
    expect(CrossDockPlanInputSchema.safeParse({ inbound: maxInbound, outbound: maxOutbound }).success).toBe(true);
  });

  it("rejects empty, oversized or unknown-field payloads", () => {
    expect(CrossDockPlanInputSchema.safeParse({ inbound: [], outbound: [outboundLine()] }).success).toBe(false);
    expect(CrossDockPlanInputSchema.safeParse({ inbound: [inboundLine()], outbound: [] }).success).toBe(false);

    const tooMany = Array.from({ length: 501 }, () => inboundLine());
    expect(CrossDockPlanInputSchema.safeParse({ inbound: tooMany, outbound: [outboundLine()] }).success).toBe(false);
    const tooManyOutbound = Array.from({ length: 501 }, () => outboundLine());
    expect(CrossDockPlanInputSchema.safeParse({ inbound: [inboundLine()], outbound: tooManyOutbound }).success).toBe(false);

    expect(CrossDockPlanInputSchema.safeParse({ inbound: [inboundLine()], outbound: [outboundLine()], extra: 1 }).success).toBe(false);
    expect(
      CrossDockPlanInputSchema.safeParse({
        inbound: [{ ...inboundLine(), extra: true }],
        outbound: [outboundLine()],
      }).success,
    ).toBe(false);
    expect(
      CrossDockPlanInputSchema.safeParse({
        inbound: [inboundLine()],
        outbound: [{ ...outboundLine(), extra: true }],
      }).success,
    ).toBe(false);
  });

  it("rejects invalid IDs, quantities and batches", () => {
    const invalidInbound: unknown[] = [
      inboundLine({ itemId: "not-a-uuid" }),
      inboundLine({ quantity: 0 }),
      inboundLine({ quantity: -1 }),
      inboundLine({ quantity: 1.5 }),
      inboundLine({ quantity: 1_000_001 }),
      inboundLine({ batch: "x".repeat(65) }),
      { itemId: itemA, quantity: 1, batch: 5 },
    ];
    for (const invalid of invalidInbound) {
      expect(CrossDockPlanInputSchema.safeParse({ inbound: [invalid], outbound: [outboundLine()] }).success).toBe(false);
    }

    const invalidOutbound: unknown[] = [
      outboundLine({ orderId: "not-a-uuid" }),
      outboundLine({ itemId: "not-a-uuid" }),
      outboundLine({ quantity: 0 }),
      outboundLine({ quantity: 1_000_001 }),
      outboundLine({ quantity: 2.5 }),
      outboundLine({ batch: "x".repeat(65) }),
    ];
    for (const invalid of invalidOutbound) {
      expect(CrossDockPlanInputSchema.safeParse({ inbound: [inboundLine()], outbound: [invalid] }).success).toBe(false);
    }
  });
});

describe("planCrossDock", () => {
  it("matches an exact item and batch", () => {
    const result = plan([inboundLine({ quantity: 10, batch: "B1" })], [
      outboundLine({ quantity: 10, batch: "B1" }),
    ]);

    expect(result).toEqual({
      matches: [{ orderId: order1, itemId: itemA, batch: "B1", quantity: 10 }],
      shortfalls: [],
      remainingInbound: [],
      summary: { matchedQuantity: 10, shortfallQuantity: 0, remainingQuantity: 0 },
    });
  });

  it("crosses batches in inbound order when the outbound line has no batch", () => {
    const result = plan(
      [
        inboundLine({ quantity: 3, batch: "B1" }),
        inboundLine({ quantity: 2, batch: "B2" }),
        inboundLine({ quantity: 4 }),
      ],
      [outboundLine({ quantity: 6 })],
    );

    expect(result.matches).toEqual([
      { orderId: order1, itemId: itemA, batch: "B1", quantity: 3 },
      { orderId: order1, itemId: itemA, batch: "B2", quantity: 2 },
      { orderId: order1, itemId: itemA, batch: "", quantity: 1 },
    ]);
    expect(result.shortfalls).toEqual([]);
    expect(result.remainingInbound).toEqual([{ itemId: itemA, batch: "", quantity: 3 }]);
    expect(result.summary).toEqual({ matchedQuantity: 6, shortfallQuantity: 0, remainingQuantity: 3 });
  });

  it("restricts a batch-specific outbound line to that batch", () => {
    const result = plan(
      [inboundLine({ quantity: 5, batch: "B1" }), inboundLine({ quantity: 5, batch: "B2" })],
      [outboundLine({ quantity: 4, batch: "B2" })],
    );

    expect(result.matches).toEqual([{ orderId: order1, itemId: itemA, batch: "B2", quantity: 4 }]);
    expect(result.remainingInbound).toEqual([
      { itemId: itemA, batch: "B1", quantity: 5 },
      { itemId: itemA, batch: "B2", quantity: 1 },
    ]);
    expect(result.summary).toEqual({ matchedQuantity: 4, shortfallQuantity: 0, remainingQuantity: 6 });
  });

  it("splits one outbound line across several inbound lines in inbound order", () => {
    const result = plan(
      [
        inboundLine({ quantity: 2, batch: "B1" }),
        inboundLine({ quantity: 3, batch: "B1" }),
        inboundLine({ quantity: 5, batch: "B2" }),
      ],
      [outboundLine({ quantity: 6 })],
    );

    expect(result.matches.map((match) => [match.batch, match.quantity])).toEqual([
      ["B1", 2],
      ["B1", 3],
      ["B2", 1],
    ]);
    expect(result.remainingInbound).toEqual([{ itemId: itemA, batch: "B2", quantity: 4 }]);
  });

  it("serves outbound lines greedily in input order and reports partial shortfalls", () => {
    const result = plan([inboundLine({ quantity: 3, batch: "B1" })], [
      outboundLine({ orderId: order1, quantity: 5, batch: "B1" }),
      outboundLine({ orderId: order2, quantity: 1 }),
    ]);

    expect(result.matches).toEqual([{ orderId: order1, itemId: itemA, batch: "B1", quantity: 3 }]);
    expect(result.shortfalls).toEqual([
      { orderId: order1, itemId: itemA, batch: "B1", quantity: 2 },
      { orderId: order2, itemId: itemA, batch: "", quantity: 1 },
    ]);
    expect(result.remainingInbound).toEqual([]);
    expect(result.summary).toEqual({ matchedQuantity: 3, shortfallQuantity: 3, remainingQuantity: 0 });
  });

  it("reports a full shortfall without touching other items", () => {
    const result = plan([inboundLine({ itemId: itemB, quantity: 5, batch: "B1" })], [
      outboundLine({ itemId: itemA, quantity: 4, batch: "B3" }),
    ]);

    expect(result.matches).toEqual([]);
    expect(result.shortfalls).toEqual([{ orderId: order1, itemId: itemA, batch: "B3", quantity: 4 }]);
    expect(result.remainingInbound).toEqual([{ itemId: itemB, batch: "B1", quantity: 5 }]);
    expect(result.summary).toEqual({ matchedQuantity: 0, shortfallQuantity: 4, remainingQuantity: 5 });
  });

  it("has no remaining inbound rows when everything is consumed", () => {
    const result = plan([inboundLine({ itemId: itemA, quantity: 2 }), inboundLine({ itemId: itemB, quantity: 3 })], [
      outboundLine({ itemId: itemA, quantity: 2 }),
      outboundLine({ orderId: order2, itemId: itemB, quantity: 3 }),
    ]);

    expect(result.shortfalls).toEqual([]);
    expect(result.remainingInbound).toEqual([]);
    expect(result.summary).toEqual({ matchedQuantity: 5, shortfallQuantity: 0, remainingQuantity: 0 });
  });

  it("aggregates remaining inbound by item and batch and sorts ascending", () => {
    const parsed = CrossDockPlanInputSchema.parse({
      inbound: [
        { itemId: itemB, quantity: 5, batch: "B2" },
        { itemId: itemA, quantity: 2, batch: "B2" },
        { itemId: itemA, quantity: 3, batch: " B1 " },
        { itemId: itemA, quantity: 4 },
        { itemId: itemA, quantity: 1, batch: "B2" },
      ],
      outbound: [{ orderId: order1, itemId: itemA, quantity: 1, batch: "B1" }],
    });
    const result = planCrossDock(parsed);

    expect(result.matches).toEqual([{ orderId: order1, itemId: itemA, batch: "B1", quantity: 1 }]);
    expect(result.remainingInbound).toEqual([
      { itemId: itemA, batch: "", quantity: 4 },
      { itemId: itemA, batch: "B1", quantity: 2 },
      { itemId: itemA, batch: "B2", quantity: 3 },
      { itemId: itemB, batch: "B2", quantity: 5 },
    ]);
    expect(result.summary).toEqual({ matchedQuantity: 1, shortfallQuantity: 0, remainingQuantity: 14 });
  });

  it("keeps outbound input order in matches and is deterministic", () => {
    const input: CrossDockPlanInput = {
      inbound: [inboundLine({ quantity: 5 })],
      outbound: [
        outboundLine({ orderId: order3, quantity: 2 }),
        outboundLine({ orderId: order1, quantity: 4 }),
      ],
    };

    const first = planCrossDock(input);
    const second = planCrossDock(input);

    expect(first).toEqual(second);
    expect(first.matches.map((match) => [match.orderId, match.quantity])).toEqual([
      [order3, 2],
      [order1, 3],
    ]);
    expect(first.shortfalls).toEqual([{ orderId: order1, itemId: itemA, batch: "", quantity: 1 }]);
  });

  it("treats a blank outbound batch as unspecified", () => {
    const parsed = CrossDockPlanInputSchema.parse({
      inbound: [{ itemId: itemA, quantity: 2, batch: "B1" }],
      outbound: [{ orderId: order1, itemId: itemA, quantity: 2, batch: "  " }],
    });
    const result = planCrossDock(parsed);

    expect(result.matches).toEqual([{ orderId: order1, itemId: itemA, batch: "B1", quantity: 2 }]);
  });
});
