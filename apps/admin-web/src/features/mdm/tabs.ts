/** Tabs of the master data page; tenant settings live on the /settings route. */
export type MdmTab = "customers" | "items" | "rates" | "accounts";

const BASE_TABS: readonly MdmTab[] = ["customers", "items", "rates"];

export function visibleMdmTabs(canAdmin: boolean): MdmTab[] {
  return canAdmin ? [...BASE_TABS, "accounts"] : [...BASE_TABS];
}
