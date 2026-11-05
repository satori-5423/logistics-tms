import { describe, expect, it } from "vitest";
import { isPreferenceDirty, preferencesToDrafts } from "./preferences.ts";

const item = { type: "shipment.delivered", in_app: true, email: false };

describe("preferencesToDrafts", () => {
  it("copies each preference into an editable draft", () => {
    expect(preferencesToDrafts([item])).toEqual({
      "shipment.delivered": { in_app: true, email: false },
    });
  });
});

describe("isPreferenceDirty", () => {
  it("reports no change for identical drafts or missing drafts", () => {
    expect(isPreferenceDirty(item, { in_app: true, email: false })).toBe(false);
    expect(isPreferenceDirty(item, undefined)).toBe(false);
  });

  it("reports a change when either channel is toggled", () => {
    expect(isPreferenceDirty(item, { in_app: false, email: false })).toBe(true);
    expect(isPreferenceDirty(item, { in_app: true, email: true })).toBe(true);
  });
});
