import { describe, expect, it, vi } from "vitest";
import {
  createFaultInjector,
  parseFaultInjection,
  type FaultRule,
} from "./fault-injection.ts";

vi.spyOn(console, "warn").mockImplementation(() => undefined);

describe("fault injection helper", () => {
  it("parses valid rules, trims strings and defaults failCount to 1", () => {
    const parsed = parseFaultInjection(
      JSON.stringify([
        {
          point: "  outbox.handler  ",
          match: "  order.created  ",
          failCount: 2,
          message: "  boom  ",
          extra: "ignored",
        },
        { point: " http.call ", match: "   ", message: "  " },
      ]),
    );
    expect(parsed).toEqual([
      {
        point: "outbox.handler",
        match: "order.created",
        failCount: 2,
        message: "boom",
      },
      { point: "http.call", failCount: 1 },
    ]);
  });

  it("returns no rules for empty or malformed configuration", () => {
    expect(parseFaultInjection()).toEqual([]);
    expect(parseFaultInjection(null)).toEqual([]);
    expect(parseFaultInjection("   ")).toEqual([]);
    expect(parseFaultInjection("not-json")).toEqual([]);
    expect(parseFaultInjection('{"point":"x"}')).toEqual([]);
    expect(parseFaultInjection("[]")).toEqual([]);

    for (const raw of [
      JSON.stringify([{}]),
      JSON.stringify([{ point: "" }]),
      JSON.stringify([{ point: 123 }]),
      JSON.stringify([{ point: "x", match: 1 }]),
      JSON.stringify([{ point: "x", failCount: 0 }]),
      JSON.stringify([{ point: "x", failCount: -1 }]),
      JSON.stringify([{ point: "x", failCount: 1.5 }]),
      JSON.stringify([{ point: "x", failCount: "2" }]),
      JSON.stringify([{ point: "x", message: 42 }]),
      JSON.stringify([{ point: "x" }, { point: "y", failCount: -1 }]),
    ]) {
      expect(parseFaultInjection(raw), raw).toEqual([]);
    }
  });

  it("honors point and match filters and decrements failCount", () => {
    const rules: FaultRule[] = [
      { point: "outbox.handler", match: "order.created", failCount: 2 },
      { point: "outbox.handler", match: "order.shipped", failCount: 1, message: "custom" },
    ];
    const injector = createFaultInjector(rules);

    expect(injector.consume("outbox.handler", "order.created")).toEqual({
      inject: true,
      message: "injected fault at outbox.handler",
    });
    expect(injector.consume("outbox.handler", "order.created")).toEqual({
      inject: true,
      message: "injected fault at outbox.handler",
    });
    expect(injector.consume("outbox.handler", "order.created")).toEqual({
      inject: false,
      message: "",
    });
    expect(injector.consume("outbox.handler", "order.shipped")).toEqual({
      inject: true,
      message: "custom",
    });
    expect(injector.consume("outbox.handler", "order.shipped")).toEqual({
      inject: false,
      message: "",
    });
    expect(injector.consume("outbox.handler")).toEqual({ inject: false, message: "" });
    expect(injector.consume("other.point", "order.created")).toEqual({
      inject: false,
      message: "",
    });
  });

  it("matches rules in order and allows multiple rules for the same point", () => {
    const injector = createFaultInjector([
      { point: "outbox.handler", failCount: 1, message: "first" },
      { point: "outbox.handler", failCount: 1, message: "second" },
    ]);
    expect(injector.consume("outbox.handler")).toEqual({ inject: true, message: "first" });
    expect(injector.consume("outbox.handler")).toEqual({ inject: true, message: "second" });
    expect(injector.consume("outbox.handler")).toEqual({ inject: false, message: "" });
  });

  it("isolates state between injector instances and does not mutate rules", () => {
    const rules: FaultRule[] = [{ point: "outbox.handler", failCount: 1 }];
    const first = createFaultInjector(rules);
    const second = createFaultInjector(rules);

    expect(first.consume("outbox.handler").inject).toBe(true);
    expect(first.consume("outbox.handler").inject).toBe(false);
    expect(second.consume("outbox.handler").inject).toBe(true);
    expect(rules[0]!.failCount).toBe(1);
  });

  it("does not inject when no rules are configured", () => {
    const injector = createFaultInjector(parseFaultInjection(undefined));
    expect(injector.consume("outbox.handler", "order.created")).toEqual({
      inject: false,
      message: "",
    });
  });
});
