import type { Pod } from "@logistics/contracts";

/** Falls back to the upload time when a POD has no explicit capture timestamp. */
export function podDisplayTime(
  pod: Pick<Pod, "capturedAt" | "createdAt">,
): string {
  return pod.capturedAt ?? pod.createdAt;
}
