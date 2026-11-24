import type { StockLocation } from "@logistics/api-client";
import type { Stock } from "@logistics/contracts";

/** Anchor used by the stock table to jump to the location management section. */
export const LOCATIONS_SECTION_ID = "stock-locations";

/** Scrolls from the stock table to the Locations card. */
export function scrollToLocations(): void {
  if (typeof document === "undefined") return;
  document.getElementById(LOCATIONS_SECTION_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export interface LocationDraft {
  warehouseId: string;
  code: string;
  name: string;
}

export interface LocationDraftErrors {
  warehouseId: boolean;
  code: boolean;
  name: boolean;
}

/** Field-level required checks for the create dialog. */
export function locationDraftErrors(draft: LocationDraft): LocationDraftErrors {
  return {
    warehouseId: draft.warehouseId === "",
    code: draft.code.trim() === "",
    name: draft.name.trim() === "",
  };
}

export function isLocationDraftValid(draft: LocationDraft): boolean {
  const errors = locationDraftErrors(draft);
  return !errors.warehouseId && !errors.code && !errors.name;
}

export function locationsForWarehouse(
  locations: readonly StockLocation[],
  warehouseId: string,
): StockLocation[] {
  return locations.filter((location) => location.warehouseId === warehouseId);
}

export function activeLocations(locations: readonly StockLocation[]): StockLocation[] {
  return locations.filter((location) => location.active);
}

/** Short code shown in the stock grid; falls back to the id when unknown. */
export function locationCode(
  locationId: string | null | undefined,
  locations: readonly StockLocation[],
): string | null {
  if (!locationId) return null;
  return locations.find((location) => location.id === locationId)?.code ?? locationId;
}

/** Only active locations can be archived. */
export function canArchiveLocation(location: Pick<StockLocation, "active">): boolean {
  return location.active;
}

/** Stock can only be put away into an active location of its own warehouse. */
export function canAssignLocation(location: StockLocation | undefined): boolean {
  return location !== undefined && location.active;
}

/** Capacity input is optional: empty means unlimited, anything else must be a whole number. */
export type CapacityParse = { valid: true; capacity: number | null } | { valid: false };

export function parseCapacityInput(text: string): CapacityParse {
  const trimmed = text.trim();
  if (trimmed === "") return { valid: true, capacity: null };
  if (!/^\d+$/.test(trimmed)) return { valid: false };
  return { valid: true, capacity: Number(trimmed) };
}

/** Units already stored in each location, used to show capacity usage. */
export function stockUnitsByLocation(stock: readonly Stock[]): Map<string, number> {
  const units = new Map<string, number>();
  for (const row of stock) {
    if (!row.locationId) continue;
    units.set(row.locationId, (units.get(row.locationId) ?? 0) + row.qtyOnHand);
  }
  return units;
}
