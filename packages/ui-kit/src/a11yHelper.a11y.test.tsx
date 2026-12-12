import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { auditElement, auditHtml, mountForA11y } from "./testing/a11y.ts";

describe("accessibility audit helper", () => {
  it("returns violations for inaccessible markup", async () => {
    const violations = await auditHtml('<button></button><img src="logo.png">');
    const ids = violations.map((violation) => violation.id);
    expect(ids).toContain("button-name");
    expect(ids).toContain("image-alt");
  });

  it("disables layout-dependent color-contrast checks by default", async () => {
    const violations = await auditHtml(
      '<p style="color:#eeeeee;background-color:#ffffff">Low contrast text</p>',
    );
    expect(violations.map((violation) => violation.id)).not.toContain("color-contrast");
  });

  it("renders an element to markup and audits it", async () => {
    const violations = await auditElement(
      createElement("section", null, createElement("h1", null, "Accessible heading")),
    );
    expect(violations).toEqual([]);
  });

  it("mounts interactively and restores jsdom globals after cleanup", async () => {
    const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");
    const documentBefore = Object.getOwnPropertyDescriptor(globalThis, "document");
    const mounted = await mountForA11y(
      createElement("section", null, createElement("h1", null, "Mounted heading")),
    );
    try {
      expect(mounted.document.querySelector("h1")?.textContent).toBe("Mounted heading");
      expect(await mounted.audit()).toEqual([]);
    } finally {
      await mounted.cleanup();
    }
    expect(Object.getOwnPropertyDescriptor(globalThis, "window")).toEqual(windowBefore);
    expect(Object.getOwnPropertyDescriptor(globalThis, "document")).toEqual(documentBefore);
  });
});
