import type { StockLocation } from "@logistics/api-client";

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
