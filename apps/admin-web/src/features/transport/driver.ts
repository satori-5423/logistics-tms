import type { DriverUser } from "@logistics/api-client";

/** Empty selection clears the assignment; otherwise the selected user id wins. */
export function toDriverUserId(selection: string): string | null {
  const value = selection.trim();
  return value ? value : null;
}

export function driverUserLabel(user: DriverUser): string {
  return `${user.username} (${user.email})`;
}
