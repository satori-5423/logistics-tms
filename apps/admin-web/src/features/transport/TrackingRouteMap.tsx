import { useEffect, useMemo, useReducer } from "react";
import { IconButton, Slider, Stack, Typography } from "@mui/material";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { useTranslation } from "react-i18next";
import type { TrackingEvent } from "@logistics/contracts";
import { RouteMap } from "@logistics/ui-kit";
import {
  initialRouteReplay,
  ROUTE_REPLAY_TICK_MS,
  routeReplayPercent,
  routeReplayReducer,
} from "./replay.ts";
import { routeCoordinates } from "./route.ts";

export default function TrackingRouteMap({ events }: { events: TrackingEvent[] }) {
  const { t } = useTranslation();
  const points = useMemo(() => routeCoordinates(events), [events]);
  const hasRoute = points.length >= 2;
  const [replay, dispatch] = useReducer(routeReplayReducer, undefined, initialRouteReplay);

  useEffect(() => {
    dispatch({ type: "routeChanged" });
  }, [points]);

  useEffect(() => {
    if (!replay.playing || !hasRoute) return;
    const timer = setInterval(() => {
      dispatch({ type: "tick" });
    }, ROUTE_REPLAY_TICK_MS);
    return () => clearInterval(timer);
  }, [replay.playing, hasRoute]);

  const percent = routeReplayPercent(replay.progress);
  const progressLabel = t("transport.routeReplayProgress", { percent });

  return (
    <>
      <RouteMap
        points={points}
        height={260}
        ariaLabel={t("transport.routeMapAria")}
        progress={hasRoute ? replay.progress : undefined}
        progressLabel={hasRoute ? progressLabel : undefined}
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
      {hasRoute ? (
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          sx={{ mt: 1, minWidth: 0, maxWidth: "100%" }}
        >
          <IconButton
            size="small"
            aria-label={t(
              replay.playing ? "transport.routeReplayPause" : "transport.routeReplayPlay",
            )}
            title={t(replay.playing ? "transport.routeReplayPause" : "transport.routeReplayPlay")}
            onClick={() => dispatch({ type: "toggle" })}
          >
            {replay.playing ? (
              <PauseIcon fontSize="small" />
            ) : (
              <PlayArrowIcon fontSize="small" />
            )}
          </IconButton>
          <IconButton
            size="small"
            aria-label={t("transport.routeReplayReset")}
            title={t("transport.routeReplayReset")}
            onClick={() => dispatch({ type: "reset" })}
          >
            <RestartAltIcon fontSize="small" />
          </IconButton>
          <Slider
            size="small"
            aria-label={t("transport.routeReplaySlider")}
            getAriaValueText={(value) =>
              t("transport.routeReplayProgress", {
                percent: routeReplayPercent(Number(value)),
              })
            }
            min={0}
            max={1}
            step={0.01}
            value={replay.progress}
            onChange={(_event, value) =>
              dispatch({ type: "scrub", progress: Number(value) })
            }
            sx={{ flexGrow: 1, minWidth: 0 }}
          />
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ minWidth: 38, textAlign: "right" }}
          >
            {percent}%
          </Typography>
        </Stack>
      ) : null}
    </>
  );
}
