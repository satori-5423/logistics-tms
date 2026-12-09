import type { Pod } from "@logistics/contracts";

function baseContentType(contentType: string): string {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Maps the stored file content type to a download extension. */
export function podFileExtension(contentType: string): string {
  switch (baseContentType(contentType)) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "application/pdf":
      return "pdf";
    default:
      return "bin";
  }
}

/** Download name built from business fields; the API returns bytes only. */
export function podDownloadFilename(
  pod: Pick<Pod, "id" | "waybillNo" | "kind">,
  contentType: string,
): string {
  return `${pod.waybillNo}-${pod.kind.toLowerCase()}-${pod.id}.${podFileExtension(contentType)}`;
}
