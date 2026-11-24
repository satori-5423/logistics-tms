import type { ToastOptions } from "@logistics/ui-kit";

/** Success toast shown after a dock appointment was booked. */
export function appointmentCreatedToast(message: string): ToastOptions {
  return { message, severity: "success" };
}
