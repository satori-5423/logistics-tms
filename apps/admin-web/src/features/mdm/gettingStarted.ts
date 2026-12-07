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

export type GettingStartedStepKey = "settings" | "masterData" | "firstOrder";

export const GETTING_STARTED_STEPS: readonly GettingStartedStepKey[] = [
  "settings",
  "masterData",
  "firstOrder",
];

export interface GettingStartedState {
  /** First incomplete step, or null when every step is done. */
  currentStep: GettingStartedStepKey | null;
  /** One-based position of the current step; equals total when all done. */
  currentIndex: number;
  doneCount: number;
  total: number;
  /** Completion percentage rounded to a whole number. */
  percent: number;
}

export function gettingStartedState(progress: GettingStartedProgress): GettingStartedState {
  const total = GETTING_STARTED_STEPS.length;
  const doneCount = GETTING_STARTED_STEPS.filter((key) => progress[key]).length;
  const incompleteIndex = GETTING_STARTED_STEPS.findIndex((key) => !progress[key]);
  return {
    currentStep: incompleteIndex === -1 ? null : GETTING_STARTED_STEPS[incompleteIndex]!,
    currentIndex: incompleteIndex === -1 ? total : incompleteIndex + 1,
    doneCount,
    total,
    percent: Math.round((doneCount / total) * 100),
  };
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
