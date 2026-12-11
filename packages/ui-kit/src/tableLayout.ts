import type { GridDensity } from "@mui/x-data-grid";

export const TABLE_LAYOUT_VERSION = 1 as const;

export const TABLE_DENSITIES: readonly GridDensity[] = ["compact", "standard", "comfortable"];

export interface TableLayout {
  version: typeof TABLE_LAYOUT_VERSION;
  columnVisibilityModel: Record<string, boolean>;
  orderedFields: string[];
  density: GridDensity;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDensity(value: unknown): value is GridDensity {
  return typeof value === "string" && TABLE_DENSITIES.includes(value as GridDensity);
}

function defaultStorage(): StorageLike | null {
  return typeof localStorage === "undefined" ? null : localStorage;
}

export function createDefaultTableLayout(fields: readonly string[]): TableLayout {
  return {
    version: TABLE_LAYOUT_VERSION,
    columnVisibilityModel: {},
    orderedFields: [...fields],
    density: "standard",
  };
}

/**
 * Filters persisted layout data against the current columns. Unknown columns are
 * dropped, newly added columns are appended in their definition order, and an
 * invalid density falls back to standard.
 */
export function normalizeTableLayout(value: unknown, fields: readonly string[]): TableLayout | null {
  if (!isRecord(value) || value.version !== TABLE_LAYOUT_VERSION) return null;
  const known = new Set(fields);

  const columnVisibilityModel: Record<string, boolean> = {};
  if (isRecord(value.columnVisibilityModel)) {
    for (const field of fields) {
      const hidden = value.columnVisibilityModel[field];
      if (typeof hidden === "boolean") columnVisibilityModel[field] = hidden;
    }
  }

  const orderedFields: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(value.orderedFields)) {
    for (const field of value.orderedFields) {
      if (typeof field === "string" && known.has(field) && !seen.has(field)) {
        seen.add(field);
        orderedFields.push(field);
      }
    }
  }
  for (const field of fields) {
    if (!seen.has(field)) orderedFields.push(field);
  }

  return {
    version: TABLE_LAYOUT_VERSION,
    columnVisibilityModel,
    orderedFields,
    density: isDensity(value.density) ? value.density : "standard",
  };
}

export function mergeTableLayout(layout: TableLayout | null, fields: readonly string[]): TableLayout | null {
  return layout ? normalizeTableLayout(layout, fields) : null;
}

export type TableLayoutPatch = Partial<
  Pick<TableLayout, "columnVisibilityModel" | "orderedFields" | "density">
>;

/**
 * Applies a user change even when no layout was stored yet. This is what makes
 * the first column order drag persist instead of being ignored.
 */
export function applyTableLayoutPatch(
  layout: TableLayout | null,
  patch: TableLayoutPatch,
  fields: readonly string[],
): TableLayout {
  const base = layout ?? createDefaultTableLayout(fields);
  return normalizeTableLayout({ ...base, ...patch }, fields) ?? createDefaultTableLayout(fields);
}

export function parseTableLayout(raw: string | null, fields: readonly string[]): TableLayout | null {
  if (!raw) return null;
  try {
    return normalizeTableLayout(JSON.parse(raw) as unknown, fields);
  } catch {
    return null;
  }
}

export function serializeTableLayout(layout: TableLayout): string {
  return JSON.stringify({ ...layout, version: TABLE_LAYOUT_VERSION });
}

export function loadTableLayout(
  storageKey: string,
  fields: readonly string[],
  storage: StorageLike | null = defaultStorage(),
): TableLayout | null {
  if (!storageKey || !storage) return null;
  try {
    return parseTableLayout(storage.getItem(storageKey), fields);
  } catch {
    return null;
  }
}

export function saveTableLayout(
  storageKey: string,
  layout: TableLayout,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storageKey || !storage) return;
  try {
    storage.setItem(storageKey, serializeTableLayout(layout));
  } catch {
    // Ignore unavailable or full storage; the in-memory layout still applies.
  }
}
