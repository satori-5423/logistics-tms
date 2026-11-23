import { describe, expect, it } from "vitest";
import { draftSavedToast } from "./draft-notice.ts";

describe("draftSavedToast", () => {
  it("uses a success toast with the localized message", () => {
    expect(draftSavedToast("Draft saved.")).toEqual({
      message: "Draft saved.",
      severity: "success",
    });
  });
});
