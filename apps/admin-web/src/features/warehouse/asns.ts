import type { AsnLine, AsnStatus, CreateAsnInput } from "@logistics/api-client";
import type { Item } from "@logistics/contracts";

export interface AsnDraftLine {
  itemId: string;
  quantity: string;
  batch: string;
  expiryDate: string;
}

export interface AsnDraft {
  asnNo: string;
  warehouseId: string;
  supplierName: string;
  expectedAt: string;
  lines: AsnDraftLine[];
}

export interface AsnDraftErrors {
  asnNo: boolean;
  warehouseId: boolean;
  supplierName: boolean;
  expectedAt: boolean;
  lineItem: boolean[];
  lineQuantity: boolean[];
  lineExpiry: boolean[];
  noLines: boolean;
}

export interface AsnValidation {
  valid: boolean;
  errors: AsnDraftErrors;
  input: CreateAsnInput | null;
}

/** Default ASN number: ASN-YYYYMMDD-HHmmss in local time. */
export function defaultAsnNo(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `ASN-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** Converts a datetime-local value to the ISO timestamp the API expects. */
export function toIsoTimestamp(value: string): string | null {
  const text = value.trim();
  if (text === "") return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseAsnQuantity(value: string): number | null {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const quantity = Number(text);
  return quantity > 0 ? quantity : null;
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Field-level validation for the create dialog; trims text and optional values. */
export function validateAsnDraft(draft: AsnDraft): AsnValidation {
  const expectedAt = toIsoTimestamp(draft.expectedAt);
  const errors: AsnDraftErrors = {
    asnNo: draft.asnNo.trim() === "",
    warehouseId: draft.warehouseId === "",
    supplierName: draft.supplierName.trim() === "",
    expectedAt: expectedAt === null,
    lineItem: [],
    lineQuantity: [],
    lineExpiry: [],
    noLines: draft.lines.length === 0,
  };

  const lines: CreateAsnInput["lines"] = [];
  draft.lines.forEach((line, index) => {
    const quantity = parseAsnQuantity(line.quantity);
    const expiry = line.expiryDate.trim();
    const expiryValid = expiry === "" || isValidDateOnly(expiry);
    errors.lineItem[index] = line.itemId === "";
    errors.lineQuantity[index] = quantity === null;
    errors.lineExpiry[index] = !expiryValid;
    if (line.itemId !== "" && quantity !== null && expiryValid) {
      lines.push({
        itemId: line.itemId,
        quantity,
        ...(line.batch.trim() ? { batch: line.batch.trim() } : {}),
        ...(expiry ? { expiryDate: expiry } : {}),
      });
    }
  });

  const valid =
    !errors.asnNo &&
    !errors.warehouseId &&
    !errors.supplierName &&
    !errors.expectedAt &&
    draft.lines.length > 0 &&
    lines.length === draft.lines.length;

  return {
    valid,
    errors,
    input:
      valid && expectedAt !== null
        ? {
            asnNo: draft.asnNo.trim(),
            warehouseId: draft.warehouseId,
            supplierName: draft.supplierName.trim(),
            expectedAt,
            lines,
          }
        : null,
  };
}

export function canReceiveAsn(status: AsnStatus): boolean {
  return status === "EXPECTED" || status === "PARTIAL";
}

export type ScanResult =
  | { ok: true; line: AsnLine }
  | { ok: false; reason: "notFound" | "full" };

/**
 * Matches a scanned code against item SKUs (case-insensitive) and returns the
 * first matching ASN line that still has quantity left in the current draft.
 */
export function findScannableLine(
  lines: readonly AsnLine[],
  items: readonly Pick<Item, "id" | "sku">[],
  scanned: string,
  draft: Readonly<Record<string, number>>,
): ScanResult {
  const code = scanned.trim().toLowerCase();
  if (code === "") return { ok: false, reason: "notFound" };
  const itemIds = new Set(
    items.filter((item) => item.sku.trim().toLowerCase() === code).map((item) => item.id),
  );
  const matches = lines.filter((line) => itemIds.has(line.itemId));
  if (matches.length === 0) return { ok: false, reason: "notFound" };
  const line = matches.find((entry) => entry.remainingQuantity - (draft[entry.id] ?? 0) > 0);
  return line ? { ok: true, line } : { ok: false, reason: "full" };
}

/** Manual quantities must be whole numbers between 1 and the remaining amount. */
export function parseReceiveQuantity(value: string, remaining: number): number | null {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const quantity = Number(text);
  return quantity > 0 && quantity <= remaining ? quantity : null;
}
