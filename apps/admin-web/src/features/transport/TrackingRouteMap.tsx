import { useTranslation } from "react-i18next";
import type { TrackingEvent } from "@logistics/contracts";
import { RouteMap } from "@logistics/ui-kit";
import { routeCoordinates } from "./route.ts";

export default function TrackingRouteMap({ events }: { events: TrackingEvent[] }) {
  const { t } = useTranslation();
  return (
    <RouteMap
      points={routeCoordinates(events)}
      height={260}
      ariaLabel={t("transport.routeMapAria")}
      labels={{
        emptyTitle: t("transport.routeMapEmpty"),
        emptyDescription: t("transport.routeMapEmptyHint"),
        start: t("transport.routeMapStart"),
        end: t("transport.routeMapEnd"),
        zoomIn: t("transport.routeMapZoomIn"),
        zoomOut: t("transport.routeMapZoomOut"),
        resetZoom: t("transport.routeMapResetZoom"),
      }}
    />
  );
}
