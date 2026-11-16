import { describe, expect, it } from "vitest";
import { BatchTraceParamSchema } from "./batch-traceability.ts";

describe("BatchTraceParamSchema", () => {
  it("accepts and trims a batch", () => {
    expect(BatchTraceParamSchema.parse({ batch: "  RAW-1  " })).toEqual({ batch: "RAW-1" });
  });

  it("rejects empty and overlong batches", () => {
    expect(BatchTraceParamSchema.safeParse({ batch: "   " }).success).toBe(false);
    expect(BatchTraceParamSchema.safeParse({ batch: "B".repeat(65) }).success).toBe(false);
    expect(BatchTraceParamSchema.safeParse({}).success).toBe(false);
  });
});
