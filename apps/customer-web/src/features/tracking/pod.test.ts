import { describe, expect, it } from "vitest";
import { podDownloadFilename, podFileExtension } from "./pod.ts";

describe("podFileExtension", () => {
  it("maps common image and document types", () => {
    expect(podFileExtension("image/jpeg")).toBe("jpg");
    expect(podFileExtension("image/png; charset=binary")).toBe("png");
    expect(podFileExtension("application/pdf")).toBe("pdf");
  });

  it("falls back to bin for unknown types", () => {
    expect(podFileExtension("application/octet-stream")).toBe("bin");
    expect(podFileExtension("")).toBe("bin");
  });
});

describe("podDownloadFilename", () => {
  it("uses the waybill, kind and pod id", () => {
    expect(
      podDownloadFilename(
        { id: "11111111-2222-3333-4444-555555555555", waybillNo: "WB-2026-000001", kind: "PHOTO" },
        "image/jpeg",
      ),
    ).toBe("WB-2026-000001-photo-11111111-2222-3333-4444-555555555555.jpg");
  });
});
