export const GETTING_STARTED_DISMISS_KEY = "logistics.gettingStarted.dismissed";

export interface GettingStartedInput {
  settings: boolean;
  warehouses: number;
  customers: number;
  items: number;
  orders: number;
}

export interface GettingStartedProgress {
  settings: boolean;
  masterData: boolean;
  firstOrder: boolean;
  allDone: boolean;
}

/** A step is done when its data exists; master data needs all three lists. */
export function gettingStartedProgress(input: GettingStartedInput): GettingStartedProgress {
  const settings = input.settings;
  const masterData = input.warehouses > 0 && input.customers > 0 && input.items > 0;
  const firstOrder = input.orders > 0;
  return { settings, masterData, firstOrder, allDone: settings && masterData && firstOrder };
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function isGettingStartedDismissed(store: Storage | null = defaultStorage()): boolean {
  try {
    return store?.getItem(GETTING_STARTED_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissGettingStarted(store: Storage | null = defaultStorage()): void {
  try {
    store?.setItem(GETTING_STARTED_DISMISS_KEY, "1");
  } catch {
    // A blocked storage must not break the dashboard.
  }
}
