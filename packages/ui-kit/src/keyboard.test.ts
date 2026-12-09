import { describe, expect, it } from "vitest";
import { isInteractiveKeyboardTarget, isRowActivationKey } from "./keyboard.ts";

describe("isRowActivationKey", () => {
  it("accepts Enter and Space", () => {
    expect(isRowActivationKey("Enter")).toBe(true);
    expect(isRowActivationKey(" ")).toBe(true);
  });

  it("ignores other keys", () => {
    expect(isRowActivationKey("ArrowDown")).toBe(false);
    expect(isRowActivationKey("Escape")).toBe(false);
    expect(isRowActivationKey("Tab")).toBe(false);
  });
});

describe("isInteractiveKeyboardTarget", () => {
  it("recognizes native controls", () => {
    expect(isInteractiveKeyboardTarget({ tagName: "BUTTON" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "a" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "INPUT" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "SELECT" })).toBe(true);
  });

  it("recognizes ARIA controls and contenteditable", () => {
    expect(isInteractiveKeyboardTarget({ tagName: "DIV", role: "button" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "SPAN", role: "link" })).toBe(true);
    expect(isInteractiveKeyboardTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("lets plain cells activate the row", () => {
    expect(isInteractiveKeyboardTarget({ tagName: "DIV" })).toBe(false);
    expect(isInteractiveKeyboardTarget({ tagName: "SPAN", role: null })).toBe(false);
  });
});
