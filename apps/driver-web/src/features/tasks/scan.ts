export const WAYBILL_MAX_LENGTH = 64;

export interface BarcodeResultLike {
  rawValue?: string;
}

export interface BarcodeDetectorLike {
  detect(source: unknown): Promise<BarcodeResultLike[]>;
}

export interface MediaTrackLike {
  stop(): void;
}

export interface MediaStreamLike {
  getTracks(): MediaTrackLike[];
}

export interface ScanEnvironment {
  BarcodeDetector?: unknown;
  navigator?: { mediaDevices?: { getUserMedia?: unknown } };
}

export type CameraFailure = "denied" | "unavailable" | "failed";

export type WaybillLookup<T> =
  | { status: "ok"; task: T }
  | { status: "invalid"; problem: "required" | "tooLong" }
  | { status: "notFound" };

export function normalizeWaybill(raw: string): string {
  return raw.trim();
}

export function waybillProblem(raw: string): "required" | "tooLong" | null {
  const value = normalizeWaybill(raw);
  if (!value) return "required";
  if (value.length > WAYBILL_MAX_LENGTH) return "tooLong";
  return null;
}

/** Exact match after trimming; waybill numbers are case-sensitive. */
export function matchWaybill<T extends { waybillNo: string }>(
  tasks: readonly T[],
  raw: string,
): T | undefined {
  const value = normalizeWaybill(raw);
  if (!value) return undefined;
  return tasks.find((task) => task.waybillNo === value);
}

export function lookupWaybill<T extends { waybillNo: string }>(
  tasks: readonly T[],
  raw: string,
): WaybillLookup<T> {
  const problem = waybillProblem(raw);
  if (problem) return { status: "invalid", problem };
  const task = matchWaybill(tasks, raw);
  return task ? { status: "ok", task } : { status: "notFound" };
}

function defaultEnvironment(): ScanEnvironment {
  const global = globalThis as { BarcodeDetector?: unknown };
  const nav =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as { mediaDevices?: { getUserMedia?: unknown } });
  return { BarcodeDetector: global.BarcodeDetector, navigator: nav };
}

/** Camera scanning needs both BarcodeDetector and getUserMedia. */
export function scannerSupported(env: ScanEnvironment = defaultEnvironment()): boolean {
  return (
    typeof env.BarcodeDetector === "function" &&
    typeof env.navigator?.mediaDevices?.getUserMedia === "function"
  );
}

export function createBarcodeDetector(
  env: ScanEnvironment = defaultEnvironment(),
): BarcodeDetectorLike | null {
  if (typeof env.BarcodeDetector !== "function") return null;
  try {
    const Ctor = env.BarcodeDetector as new () => BarcodeDetectorLike;
    return new Ctor();
  } catch {
    return null;
  }
}

export function stopStream(stream: MediaStreamLike | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore tracks that are already stopped.
    }
  }
}

export async function firstBarcode(
  detector: BarcodeDetectorLike,
  source: unknown,
): Promise<string | null> {
  const results = await detector.detect(source);
  for (const result of results) {
    const value = normalizeWaybill(result.rawValue ?? "");
    if (value) return value;
  }
  return null;
}

export function cameraFailure(error: unknown): CameraFailure {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "denied";
  }
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "NotReadableError" ||
    name === "OverconstrainedError" ||
    name === "NotSupportedError"
  ) {
    return "unavailable";
  }
  return "failed";
}
