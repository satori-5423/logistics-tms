import { describe, expect, it } from "vitest";
import { quotePdfFilename } from "./quote-pdf.ts";

describe("quotePdfFilename", () => {
  it("uses the UTC calendar day", () => {
    expect(quotePdfFilename(new Date("2026-12-12T23:30:00.000Z"))).toBe(
      "freight-quote-2026-12-12.pdf",
    );
    expect(quotePdfFilename(new Date("2027-01-01T00:00:00.000Z"))).toBe(
      "freight-quote-2027-01-01.pdf",
    );
  });
});
