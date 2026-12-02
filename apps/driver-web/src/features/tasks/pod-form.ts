import type { PodKind } from "@logistics/contracts";

export const POD_KINDS: readonly PodKind[] = ["PHOTO", "SIGNATURE", "DOCUMENT"];
export const MAX_POD_BYTES = 10 * 1024 * 1024;

export interface PodForm {
  kind: PodKind;
  note: string;
  receivedBy: string;
}

export type PodFileProblem = "required" | "type" | "size" | null;

export const EMPTY_POD_FORM: PodForm = { kind: "PHOTO", note: "", receivedBy: "" };

export function podFileProblem(file: File | null): PodFileProblem {
  if (!file) return "required";
  const allowed = file.type.startsWith("image/") || file.type === "application/pdf";
  if (!allowed) return "type";
  if (file.size > MAX_POD_BYTES) return "size";
  return null;
}

export function formatFileSize(bytes: number, locale = "en"): string {
  if (bytes < 1024 * 1024) {
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit: "kilobyte",
      maximumFractionDigits: 0,
    }).format(Math.max(1, bytes / 1024));
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "megabyte",
    maximumFractionDigits: 1,
  }).format(bytes / (1024 * 1024));
}

export function podInput(file: File, form: PodForm) {
  return {
    file,
    filename: file.name,
    kind: form.kind,
    note: form.note.trim() || undefined,
    receivedBy: form.receivedBy.trim() || undefined,
  };
}
