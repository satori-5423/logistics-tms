export const REPORTING_SAVED_VIEWS_KEY = "logistics.reporting.savedViews";
export const MAX_SAVED_VIEWS = 20;

export type SavedViewTab = "summary" | "operations" | "kpi";

export interface ReportViewSelection {
  from: string;
  to: string;
  groupBy: string;
}

export interface SavedView extends ReportViewSelection {
  id: string;
  name: string;
  tab: SavedViewTab;
}

export interface SavedViewInput extends ReportViewSelection {
  name: string;
  tab: SavedViewTab;
  id?: string;
}

export type SavedViewError = "nameRequired" | "duplicate" | "limit";

export type SavedViewResult =
  | { ok: true; view: SavedView; views: SavedView[] }
  | { ok: false; error: SavedViewError };

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isSavedView(value: unknown): value is SavedView {
  if (!value || typeof value !== "object") return false;
  const view = value as Record<string, unknown>;
  return (
    typeof view["id"] === "string" &&
    typeof view["name"] === "string" &&
    (view["tab"] === "summary" || view["tab"] === "operations" || view["tab"] === "kpi") &&
    typeof view["from"] === "string" &&
    typeof view["to"] === "string" &&
    typeof view["groupBy"] === "string"
  );
}

export function createSavedView(
  views: readonly SavedView[],
  input: SavedViewInput,
): SavedViewResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "nameRequired" };
  if (views.some((view) => view.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: "duplicate" };
  }
  if (views.length >= MAX_SAVED_VIEWS) return { ok: false, error: "limit" };
  const view: SavedView = {
    id: input.id ?? newId(),
    name,
    tab: input.tab,
    from: input.from,
    to: input.to,
    groupBy: input.groupBy,
  };
  return { ok: true, view, views: [...views, view] };
}

export function removeSavedView(views: readonly SavedView[], id: string): SavedView[] {
  return views.filter((view) => view.id !== id);
}

export interface SavedViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadSavedViews(storage: SavedViewStorage): SavedView[] {
  try {
    const raw = storage.getItem(REPORTING_SAVED_VIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isSavedView).slice(0, MAX_SAVED_VIEWS) : [];
  } catch {
    return [];
  }
}

export function persistSavedViews(storage: SavedViewStorage, views: readonly SavedView[]): void {
  try {
    storage.setItem(REPORTING_SAVED_VIEWS_KEY, JSON.stringify(views));
  } catch {
    // Storage may be unavailable or full; the current session still keeps the list in memory.
  }
}
