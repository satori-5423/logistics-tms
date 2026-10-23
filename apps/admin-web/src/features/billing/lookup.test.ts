import { describe, expect, it } from "vitest";
import type { Customer, Order } from "@logistics/contracts";
import { customerLabel, orderLabel } from "./lookup.ts";

const customer = { id: "customer-1", name: "Acme Logistics" } as Customer;
const order = { id: "order-1", reference: "ORD-2026-000001" } as Order;

describe("customerLabel", () => {
  it("resolves known customers", () => {
    expect(customerLabel([customer], "customer-1")).toBe("Acme Logistics");
  });

  it("falls back for unknown or missing customers", () => {
    expect(customerLabel([customer], "customer-2")).toBe("customer-2");
    expect(customerLabel([customer], null)).toBe("-");
  });
});

describe("orderLabel", () => {
  it("resolves known orders and falls back for unknown ids", () => {
    expect(orderLabel([order], "order-1")).toBe("ORD-2026-000001");
    expect(orderLabel([order], "order-2")).toBe("order-2");
  });
});
