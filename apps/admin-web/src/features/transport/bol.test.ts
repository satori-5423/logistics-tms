import { describe, expect, it } from "vitest";
import { waybillDrawerZIndex } from "./bol.ts";

describe("waybillDrawerZIndex", () => {
  it("stacks above the app bar and navigation drawer", () => {
    const drawer = 1200;
    expect(waybillDrawerZIndex(drawer)).toBeGreaterThan(drawer + 2);
  });
});
