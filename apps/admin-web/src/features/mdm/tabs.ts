/** Tabs of the master data page; tenant settings live on the /settings route. */
export type MdmTab = "customers" | "items" | "rates" | "duplicates" | "accounts";

const BASE_TABS: readonly MdmTab[] = ["customers", "items", "rates", "duplicates"];

export function visibleMdmTabs(canAdmin: boolean): MdmTab[] {
  return canAdmin ? [...BASE_TABS, "accounts"] : [...BASE_TABS];
}
