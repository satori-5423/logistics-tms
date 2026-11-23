import type { ToastOptions } from "@logistics/ui-kit";

/** Success toast shown after a draft was created or updated. */
export function draftSavedToast(message: string): ToastOptions {
  return { message, severity: "success" };
}
