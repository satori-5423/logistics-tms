import { describe, expect, it } from "vitest";
import {
  cameraFailure,
  createBarcodeDetector,
  firstBarcode,
  lookupWaybill,
  matchWaybill,
  normalizeWaybill,
  scannerSupported,
  stopStream,
  waybillProblem,
} from "./scan.ts";

const tasks = [
  { id: "1", waybillNo: "WB-2026-000001" },
  { id: "2", waybillNo: "WB-2026-000002" },
];

describe("waybill helpers", () => {
  it("trims input and validates 1..64 characters", () => {
    expect(normalizeWaybill("  WB-1  ")).toBe("WB-1");
    expect(waybillProblem("   ")).toBe("required");
    expect(waybillProblem("a".repeat(64))).toBeNull();
    expect(waybillProblem(` ${"a".repeat(65)} `)).toBe("tooLong");
  });

  it("matches assigned tasks exactly after trimming", () => {
    expect(matchWaybill(tasks, "  WB-2026-000001 ")).toEqual(tasks[0]);
    expect(matchWaybill(tasks, "wb-2026-000001")).toBeUndefined();
    expect(matchWaybill(tasks, "")).toBeUndefined();
  });

  it("looks up a waybill and reports invalid or missing values", () => {
    expect(lookupWaybill(tasks, "WB-2026-000002")).toEqual({ status: "ok", task: tasks[1] });
    expect(lookupWaybill(tasks, "  ")).toEqual({ status: "invalid", problem: "required" });
    expect(lookupWaybill(tasks, "x".repeat(65))).toEqual({
      status: "invalid",
      problem: "tooLong",
    });
    expect(lookupWaybill(tasks, "WB-9999")).toEqual({ status: "notFound" });
  });
});

describe("barcode scanning helpers", () => {
  it("requires BarcodeDetector and getUserMedia", () => {
    const getUserMedia = () => Promise.resolve(null);
    expect(
      scannerSupported({
        BarcodeDetector: function Detector() {},
        navigator: { mediaDevices: { getUserMedia } },
      }),
    ).toBe(true);
    expect(
      scannerSupported({ navigator: { mediaDevices: { getUserMedia } } }),
    ).toBe(false);
    expect(scannerSupported({ BarcodeDetector: function Detector() {} })).toBe(false);
    expect(scannerSupported({})).toBe(false);
  });

  it("creates a detector and returns null when unavailable or throwing", () => {
    class Detector {
      detect() {
        return Promise.resolve([]);
      }
    }
    expect(createBarcodeDetector({ BarcodeDetector: Detector })).toBeInstanceOf(Detector);
    expect(createBarcodeDetector({})).toBeNull();
    expect(
      createBarcodeDetector({
        BarcodeDetector: function Broken() {
          throw new Error("unsupported");
        },
      }),
    ).toBeNull();
  });

  it("picks the first non-empty trimmed barcode", async () => {
    const detector = {
      detect: async () => [{ rawValue: "   " }, { rawValue: " WB-7 " }],
    };
    await expect(firstBarcode(detector, {})).resolves.toBe("WB-7");
    const empty = { detect: async () => [] };
    await expect(firstBarcode(empty, {})).resolves.toBeNull();
  });

  it("stops every track on a stream", () => {
    const stops: number[] = [];
    stopStream({
      getTracks: () => [
        { stop: () => stops.push(1) },
        { stop: () => stops.push(2) },
      ],
    });
    expect(stops).toEqual([1, 2]);
    expect(() => stopStream(null)).not.toThrow();
  });

  it("classifies camera failures", () => {
    expect(cameraFailure({ name: "NotAllowedError" })).toBe("denied");
    expect(cameraFailure({ name: "SecurityError" })).toBe("denied");
    expect(cameraFailure({ name: "NotFoundError" })).toBe("unavailable");
    expect(cameraFailure({ name: "NotReadableError" })).toBe("unavailable");
    expect(cameraFailure(new Error("boom"))).toBe("failed");
    expect(cameraFailure(null)).toBe("failed");
  });
});
