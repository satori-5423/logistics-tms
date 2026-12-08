import type { Principal } from "@logistics/api-client";

export type CustomerBinding = "bound" | "pending";

export interface AccountSummary {
  username: string;
  binding: CustomerBinding;
  customerReference: string | null;
}

/**
 * Derives the customer portal account view from the authenticated principal.
 * A principal carries `customerId` only after staff approve the account.
 */
export function accountSummary(
  principal: Pick<Principal, "username" | "customerId">,
): AccountSummary {
  return {
    username: principal.username,
    binding: principal.customerId ? "bound" : "pending",
    customerReference: principal.customerId ?? null,
  };
}
