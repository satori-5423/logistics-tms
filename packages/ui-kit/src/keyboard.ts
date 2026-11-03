export interface KeyboardTargetLike {
  tagName?: string;
  role?: string | null;
  isContentEditable?: boolean;
}

/** Enter and Space are the standard activation keys for buttons and cells. */
export function isRowActivationKey(key: string): boolean {
  return key === "Enter" || key === " ";
}

/**
 * Enter inside a control embedded in a grid cell should operate that control,
 * not also trigger the row's click handler.
 */
export function isInteractiveKeyboardTarget(target: KeyboardTargetLike): boolean {
  const tagName = target.tagName?.toLowerCase();
  if (target.isContentEditable) return true;
  if (target.role && ["button", "link", "checkbox", "radio", "switch", "menuitem"].includes(target.role)) {
    return true;
  }
  return tagName === "input" || tagName === "textarea" || tagName === "select" || tagName === "button" || tagName === "a";
}
