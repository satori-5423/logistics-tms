import type { Money } from "@logistics/contracts";

/** Fallback freight fee when no rate rule matches, matching delivery pricing. */
export const FLAT_FREIGHT_FEE: Money = { amount: 5000, currency: "CNY" };
