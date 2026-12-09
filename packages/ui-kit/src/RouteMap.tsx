import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, IconButton, Stack, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RemoveIcon from "@mui/icons-material/Remove";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import EmptyState from "./EmptyState.tsx";
import { projectRoute, routeProgressAt, type RouteMapCoordinate } from "./routeMap.ts";

interface RouteMapLabels {
  emptyTitle: string;
  emptyDescription?: string;
  zoomIn: string;
  zoomOut: string;
  resetZoom: string;
  /** Optional label rendered next to the first point. */
  start?: string;
  /** Optional label rendered next to the last point. */
  end?: string;
}

interface RouteMapProps {
  /** Points in travel order; coordinates are required, status/time are optional. */
  points: readonly RouteMapCoordinate[];
  labels: RouteMapLabels;
  height?: number;
  padding?: number;
  emptyState?: ReactNode;
  ariaLabel?: string;
  /** Optional replay progress from 0 to 1; clamped, with NaN treated as 0. */
  progress?: number;
  /** Accessible label for the replay marker when progress is supplied. */
  progressLabel?: string;
}

const FALLBACK_WIDTH = 640;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.5;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(2))));
}

export default function RouteMap({
  points,
  labels,
  height = 320,
  padding = 28,
  emptyState,
  ariaLabel,
  progress,
  progressLabel,
}: RouteMapProps) {
  const theme = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => setMeasuredWidth(element.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = measuredWidth > 0 ? measuredWidth : FALLBACK_WIDTH;
  const projection = useMemo(
    () => projectRoute(points, width, height, padding),
    [height, padding, points, width],
  );
  const hasRoute = (projection?.points.length ?? 0) >= 2;
  const progressState = useMemo(
    () => (progress === undefined || !projection ? null : routeProgressAt(projection.points, progress)),
    [progress, projection],
  );

  const viewBox = useMemo(() => {
    if (!projection) return `0 0 ${width} ${height}`;
    if (zoom === 1) return projection.viewBox;
    const zoomedWidth = projection.width / zoom;
    const zoomedHeight = projection.height / zoom;
    return `${(projection.width - zoomedWidth) / 2} ${(projection.height - zoomedHeight) / 2} ${zoomedWidth} ${zoomedHeight}`;
  }, [height, projection, width, zoom]);

  if (!hasRoute || !projection) {
    return (
      <Box ref={containerRef} sx={{ width: "100%", minWidth: 0, maxWidth: "100%" }}>
        <Box
          sx={{
            minHeight: height,
            display: "grid",
            placeItems: "center",
            bgcolor: "action.hover",
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
          }}
        >
          {emptyState ?? <EmptyState title={labels.emptyTitle} description={labels.emptyDescription} />}
        </Box>
      </Box>
    );
  }

  const first = projection.points[0]!;
  const last = projection.points[projection.points.length - 1]!;
  const labelOffset = 10 / zoom;

  return (
    <Box ref={containerRef} sx={{ width: "100%", minWidth: 0, maxWidth: "100%" }}>
      <Box sx={{ position: "relative", width: "100%", minWidth: 0 }}>
        <Box
          component="svg"
          viewBox={viewBox}
          width="100%"
          height={height}
          role="img"
          aria-label={ariaLabel}
          sx={{
            display: "block",
            width: "100%",
            maxWidth: "100%",
            bgcolor: "action.hover",
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
            overflow: "hidden",
          }}
        >
          <path
            d={projection.path}
            fill="none"
            stroke={progress === undefined ? theme.palette.primary.main : theme.palette.text.disabled}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          {progressState ? (
            <path
              d={progressState.path}
              fill="none"
              stroke={theme.palette.primary.main}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {projection.points.map((point, index) => {
            const endpoint = index === 0 || index === projection.points.length - 1;
            const color =
              index === 0
                ? theme.palette.success.main
                : index === projection.points.length - 1
                  ? theme.palette.error.main
                  : theme.palette.primary.main;
            return (
              <circle
                key={`${point.latitude}:${point.longitude}:${index}`}
                cx={point.x}
                cy={point.y}
                r={(endpoint ? 6 : 2.5) / zoom}
                fill={color}
                stroke={theme.palette.background.paper}
                strokeWidth={2 / zoom}
              />
            );
          })}
          {progressState ? (
            <circle
              cx={progressState.point.x}
              cy={progressState.point.y}
              r={8 / zoom}
              fill={theme.palette.primary.main}
              stroke={theme.palette.background.paper}
              strokeWidth={2.5 / zoom}
              data-progress={progressState.progress}
              role={progressLabel ? "img" : undefined}
              aria-label={progressLabel}
            />
          ) : null}
          {labels.start ? (
            <text
              x={first.x + labelOffset}
              y={first.y - labelOffset}
              fontSize={12 / zoom}
              fill={theme.palette.text.secondary}
            >
              {labels.start}
            </text>
          ) : null}
          {labels.end ? (
            <text
              x={last.x - labelOffset}
              y={last.y - labelOffset}
              fontSize={12 / zoom}
              textAnchor="end"
              fill={theme.palette.text.secondary}
            >
              {labels.end}
            </text>
          ) : null}
        </Box>
        <Stack
          direction="row"
          spacing={0.5}
          sx={{
            position: "absolute",
            top: 8,
            right: 8,
            p: 0.5,
            borderRadius: 1,
            bgcolor: "background.paper",
            boxShadow: 1,
          }}
        >
          <IconButton
            size="small"
            aria-label={labels.zoomOut}
            title={labels.zoomOut}
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value / ZOOM_STEP))}
          >
            <RemoveIcon fontSize="small" />
          </IconButton>
          <IconButton
            size="small"
            aria-label={labels.zoomIn}
            title={labels.zoomIn}
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value * ZOOM_STEP))}
          >
            <AddIcon fontSize="small" />
          </IconButton>
          <IconButton
            size="small"
            aria-label={labels.resetZoom}
            title={labels.resetZoom}
            disabled={zoom === MIN_ZOOM}
            onClick={() => setZoom(MIN_ZOOM)}
          >
            <RestartAltIcon fontSize="small" />
          </IconButton>
        </Stack>
      </Box>
    </Box>
  );
}
