import type { Customer, Order } from "@logistics/contracts";

/** Resolves a customer id to its display name, falling back to the id. */
export function customerLabel(customers: readonly Customer[], customerId: string | null): string {
  if (!customerId) return "-";
  return customers.find((customer) => customer.id === customerId)?.name ?? customerId;
}

/** Resolves an order id to its reference, falling back to the id. */
export function orderLabel(orders: readonly Order[], orderId: string): string {
  return orders.find((order) => order.id === orderId)?.reference ?? orderId;
}
