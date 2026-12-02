import { describe, expect, it } from "vitest";
import {
  EMPTY_POD_FORM,
  MAX_POD_BYTES,
  formatFileSize,
  podFileProblem,
  podInput,
} from "./pod-form.ts";

function file(type: string, size = 1024): File {
  return new File([new Uint8Array(size)], "pod.jpg", { type });
}

describe("podFileProblem", () => {
  it("requires a file", () => {
    expect(podFileProblem(null)).toBe("required");
  });

  it("accepts images and PDFs and rejects other types", () => {
    expect(podFileProblem(file("image/jpeg"))).toBeNull();
    expect(podFileProblem(file("application/pdf"))).toBeNull();
    expect(podFileProblem(file("text/plain"))).toBe("type");
  });

  it("rejects files above the limit", () => {
    expect(podFileProblem(file("image/png", MAX_POD_BYTES + 1))).toBe("size");
  });
});

describe("formatFileSize", () => {
  it("formats KB and MB", () => {
    expect(formatFileSize(2048, "en")).toBe("2 kB");
    expect(formatFileSize(2 * 1024 * 1024, "en")).toBe("2 MB");
  });
});

describe("podInput", () => {
  it("trims optional metadata and keeps the file", () => {
    const fileValue = file("image/png");
    expect(podInput(fileValue, { ...EMPTY_POD_FORM, kind: "SIGNATURE", note: "  signed  ", receivedBy: " " })).toEqual({
      file: fileValue,
      filename: "pod.jpg",
      kind: "SIGNATURE",
      note: "signed",
      receivedBy: undefined,
    });
  });
});
