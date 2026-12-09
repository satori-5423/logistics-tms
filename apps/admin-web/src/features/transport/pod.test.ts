import { describe, expect, it } from "vitest";
import { podDownloadFilename, podFileExtension } from "./pod.ts";

describe("podFileExtension", () => {
  it("maps common content types", () => {
    expect(podFileExtension("image/jpeg")).toBe("jpg");
    expect(podFileExtension("image/jpg")).toBe("jpg");
    expect(podFileExtension("image/png")).toBe("png");
    expect(podFileExtension("image/webp")).toBe("webp");
    expect(podFileExtension("application/pdf")).toBe("pdf");
  });

  it("handles parameters and unknown types", () => {
    expect(podFileExtension("image/jpeg; charset=binary")).toBe("jpg");
    expect(podFileExtension("")).toBe("bin");
    expect(podFileExtension("application/octet-stream")).toBe("bin");
  });
});

describe("podDownloadFilename", () => {
  it("includes the waybill, kind and pod id", () => {
    expect(
      podDownloadFilename(
        { id: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d", waybillNo: "WB-2026-000001", kind: "PHOTO" },
        "image/png",
      ),
    ).toBe("WB-2026-000001-photo-8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d.png");
  });
});
