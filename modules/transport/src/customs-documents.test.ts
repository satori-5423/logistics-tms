import { describe, expect, it } from "vitest";
import { CUSTOMS_DOCUMENT_KINDS, CreateCustomsDocumentInputSchema } from "./customs-documents.ts";

const fileId = "11111111-1111-4111-8111-111111111111";

describe("CreateCustomsDocumentInputSchema", () => {
  it("accepts every supported kind", () => {
    for (const kind of CUSTOMS_DOCUMENT_KINDS) {
      expect(CreateCustomsDocumentInputSchema.safeParse({ fileId, kind }).success).toBe(true);
    }
  });

  it("trims the reference number and keeps it optional", () => {
    expect(CreateCustomsDocumentInputSchema.parse({ fileId, kind: "OTHER", referenceNo: "  EXP-2026-1  " })).toEqual({
      fileId,
      kind: "OTHER",
      referenceNo: "EXP-2026-1",
    });
    expect(
      CreateCustomsDocumentInputSchema.parse({ fileId, kind: "PACKING_LIST", referenceNo: "   " }).referenceNo,
    ).toBe("");
  });

  it("rejects unknown kinds, malformed file ids and over-long references", () => {
    expect(CreateCustomsDocumentInputSchema.safeParse({ fileId, kind: "INVOICE" }).success).toBe(false);
    expect(CreateCustomsDocumentInputSchema.safeParse({ fileId: "nope", kind: "OTHER" }).success).toBe(false);
    expect(
      CreateCustomsDocumentInputSchema.safeParse({ fileId, kind: "OTHER", referenceNo: "x".repeat(65) }).success,
    ).toBe(false);
  });
});
