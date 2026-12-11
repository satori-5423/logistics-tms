import { Box, Stack, Typography, useTheme } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { useTranslation } from "react-i18next";
import EmptyState from "./EmptyState.tsx";

interface LineChartSeries {
  label: string;
  values: number[];
}

interface LineChartProps {
  series: LineChartSeries[];
  categories?: string[];
  height?: number;
  ariaLabel?: string;
}

interface BarChartItem {
  label: string;
  value: number;
}

interface BarChartProps {
  items: BarChartItem[];
  height?: number;
  ariaLabel?: string;
}

interface PieChartSlice {
  label: string;
  value: number;
}

interface PieChartProps {
  slices: PieChartSlice[];
  size?: number;
  ariaLabel?: string;
}

export interface ChartRange {
  min: number;
  max: number;
}

export interface ChartPoint {
  x: number;
  y: number;
}

export interface BarRect {
  x: number;
  y: number;
  width: number;
  height: number;
  baseline: number;
  value: number;
}

export interface PieSliceLayout {
  label: string;
  value: number;
  fraction: number;
  startAngle: number;
  endAngle: number;
}

const CHART_VIEW_WIDTH = 640;
const CHART_PADDING = 32;
const MAX_AXIS_LABELS = 6;
const CHART_COLOR_KEYS = ["primary", "secondary", "success", "warning", "error", "info"] as const;

function chartColors(theme: Theme): string[] {
  return CHART_COLOR_KEYS.map((key) => theme.palette[key].main);
}

function normalizeHeight(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 240;
}

function normalizeSize(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 240;
}

function gridPositions(height: number, padding: number): number[] {
  const innerHeight = Math.max(1, height - padding * 2);
  return [0, 0.25, 0.5, 0.75, 1].map((fraction) => padding + innerHeight * fraction);
}

function xForIndex(index: number, count: number, width: number, padding: number): number {
  const innerWidth = Math.max(1, width - padding * 2);
  return count <= 1
    ? padding + innerWidth / 2
    : padding + (innerWidth * index) / (count - 1);
}

function slotCenterX(index: number, count: number, width: number, padding: number): number {
  const innerWidth = Math.max(1, width - padding * 2);
  return padding + (innerWidth / Math.max(1, count)) * (index + 0.5);
}

function sampledIndices(count: number, max = MAX_AXIS_LABELS): number[] {
  if (count <= 0) return [];
  if (count <= max) return Array.from({ length: count }, (_, index) => index);
  const indices = new Set<number>();
  for (let index = 0; index < max; index += 1) {
    indices.add(Math.round((index * (count - 1)) / (max - 1)));
  }
  return [...indices].sort((left, right) => left - right);
}

/** Symmetric chart range that always includes the zero baseline. */
export function chartValueRange(values: readonly number[]): ChartRange {
  const finite = values.filter((value) => Number.isFinite(value));
  const minValue = finite.length > 0 ? Math.min(...finite) : 0;
  const maxValue = finite.length > 0 ? Math.max(...finite) : 0;
  const min = Math.min(0, minValue);
  let max = Math.max(0, maxValue);
  if (min === max) max = min + 1;
  return { min, max };
}

export function projectLinePoints(
  values: readonly number[],
  range: ChartRange,
  width: number,
  height: number,
  padding = CHART_PADDING,
  pointCount = values.length,
): ChartPoint[] {
  const count = Math.max(1, pointCount);
  const innerHeight = Math.max(1, height - padding * 2);
  const span = range.max - range.min || 1;
  return values.map((raw, index) => {
    const value = Number.isFinite(raw) ? raw : 0;
    const ratio = Math.min(1, Math.max(0, (value - range.min) / span));
    return {
      x: xForIndex(index, count, width, padding),
      y: padding + innerHeight * (1 - ratio),
    };
  });
}

export function barRects(
  items: readonly { value: number }[],
  width: number,
  height: number,
  padding = CHART_PADDING,
): BarRect[] {
  if (items.length === 0) return [];
  const range = chartValueRange(items.map((item) => item.value));
  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);
  const span = range.max - range.min || 1;
  const zeroY = padding + innerHeight * ((range.max - 0) / span);
  const slot = innerWidth / items.length;
  const barWidth = Math.max(2, Math.min(48, slot * 0.62));
  return items.map((item, index) => {
    const value = Number.isFinite(item.value) ? item.value : 0;
    const valueY = padding + innerHeight * ((range.max - value) / span);
    const y = Math.min(zeroY, valueY);
    return {
      x: padding + slot * index + (slot - barWidth) / 2,
      y,
      width: barWidth,
      height: Math.abs(zeroY - valueY),
      baseline: zeroY,
      value,
    };
  });
}

export function pieSliceLayouts(
  slices: readonly { label: string; value: number }[],
): PieSliceLayout[] {
  const positive = slices.filter((slice) => Number.isFinite(slice.value) && slice.value > 0);
  const total = positive.reduce((sum, slice) => sum + slice.value, 0);
  if (total <= 0) return [];
  let angle = -Math.PI / 2;
  return positive.map((slice) => {
    const fraction = slice.value / total;
    const startAngle = angle;
    angle += fraction * Math.PI * 2;
    return {
      label: slice.label,
      value: slice.value,
      fraction,
      startAngle,
      endAngle: angle,
    };
  });
}

function polarPoint(
  centerX: number,
  centerY: number,
  radius: number,
  angle: number,
): ChartPoint {
  return {
    x: centerX + radius * Math.cos(angle),
    y: centerY + radius * Math.sin(angle),
  };
}

export function pieArcPath(
  centerX: number,
  centerY: number,
  radius: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = Math.max(0, Math.min(Math.PI * 2, endAngle - startAngle));
  if (sweep <= 1e-9 || radius <= 0) return "";
  const start = polarPoint(centerX, centerY, radius, startAngle);
  if (sweep >= Math.PI * 2 - 1e-9) {
    const middle = polarPoint(centerX, centerY, radius, startAngle + Math.PI);
    return [
      `M ${centerX.toFixed(2)} ${centerY.toFixed(2)}`,
      `L ${start.x.toFixed(2)} ${start.y.toFixed(2)}`,
      `A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 1 1 ${middle.x.toFixed(2)} ${middle.y.toFixed(2)}`,
      `A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 1 1 ${start.x.toFixed(2)} ${start.y.toFixed(2)}`,
      "Z",
    ].join(" ");
  }
  const end = polarPoint(centerX, centerY, radius, startAngle + sweep);
  const largeArc = sweep > Math.PI ? 1 : 0;
  return [
    `M ${centerX.toFixed(2)} ${centerY.toFixed(2)}`,
    `L ${start.x.toFixed(2)} ${start.y.toFixed(2)}`,
    `A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function ChartEmpty({
  height,
  ariaLabel,
  title,
}: {
  height: number;
  ariaLabel?: string;
  title: string;
}) {
  return (
    <Box
      role="img"
      aria-label={ariaLabel}
      sx={{ width: "100%", minWidth: 0, maxWidth: "100%", borderRadius: 2, overflow: "hidden" }}
    >
      <EmptyState title={title} minHeight={height} />
    </Box>
  );
}

function ChartLegend({ items }: { items: Array<{ label: string; color: string }> }) {
  if (items.length === 0) return null;
  return (
    <Stack
      direction="row"
      gap={1.5}
      sx={{ mt: 1, flexWrap: "wrap", rowGap: 0.5, minWidth: 0 }}
    >
      {items.map((item, index) => (
        <Stack key={`${item.label}:${index}`} direction="row" spacing={0.75} alignItems="center">
          <Box
            aria-hidden="true"
            sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: item.color, flexShrink: 0 }}
          />
          <Typography variant="caption" color="text.secondary">
            {item.label}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

export function LineChart({ series, categories, height = 240, ariaLabel }: LineChartProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const chartHeight = normalizeHeight(height);
  const drawable = series.filter((item) => item.values.length >= 2);
  const pointCount = Math.max(
    categories?.length ?? 0,
    ...drawable.map((item) => item.values.length),
    0,
  );

  if (drawable.length === 0 || pointCount < 2) {
    return <ChartEmpty height={chartHeight} ariaLabel={ariaLabel} title={t("common.empty")} />;
  }

  const width = CHART_VIEW_WIDTH;
  const padding = CHART_PADDING;
  const range = chartValueRange(drawable.flatMap((item) => item.values));
  const colors = chartColors(theme);
  const gridYs = gridPositions(chartHeight, padding);
  const categoryIndices = categories
    ? sampledIndices(Math.min(categories.length, pointCount))
    : [];

  return (
    <Box
      sx={{
        width: "100%",
        minWidth: 0,
        maxWidth: "100%",
        borderRadius: 2,
        overflow: "hidden",
        bgcolor: "background.paper",
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${chartHeight}`}
        width="100%"
        height={chartHeight}
        role="img"
        aria-label={ariaLabel}
        style={{ display: "block", maxWidth: "100%" }}
        data-chart="line"
      >
        {gridYs.map((y, index) => (
          <line
            key={`grid-${index}`}
            x1={padding}
            x2={width - padding}
            y1={y}
            y2={y}
            stroke={theme.palette.divider}
            strokeWidth={1}
          />
        ))}
        <line
          x1={padding}
          x2={padding}
          y1={padding}
          y2={chartHeight - padding}
          stroke={theme.palette.text.secondary}
          strokeWidth={1}
        />
        <line
          x1={padding}
          x2={width - padding}
          y1={chartHeight - padding}
          y2={chartHeight - padding}
          stroke={theme.palette.text.secondary}
          strokeWidth={1}
        />
        {drawable.map((item, seriesIndex) => {
          const points = projectLinePoints(
            item.values,
            range,
            width,
            chartHeight,
            padding,
            pointCount,
          );
          const color = colors[seriesIndex % colors.length]!;
          return (
            <g key={`${item.label}:${seriesIndex}`} data-series={item.label}>
              <polyline
                points={points.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ")}
                fill="none"
                stroke={color}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {points.map((point, pointIndex) => (
                <circle key={pointIndex} cx={point.x} cy={point.y} r={3} fill={color} />
              ))}
            </g>
          );
        })}
        {categories
          ? categoryIndices.map((index) => {
              const label = categories[index];
              return label === undefined ? null : (
                <text
                  key={`category-${index}`}
                  x={xForIndex(index, pointCount, width, padding)}
                  y={chartHeight - 10}
                  textAnchor="middle"
                  fontSize={11}
                  fill={theme.palette.text.secondary}
                >
                  {label}
                </text>
              );
            })
          : null}
      </svg>
      <ChartLegend
        items={drawable.map((item, index) => ({
          label: item.label,
          color: colors[index % colors.length]!,
        }))}
      />
    </Box>
  );
}

export function BarChart({ items, height = 240, ariaLabel }: BarChartProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const chartHeight = normalizeHeight(height);

  if (items.length === 0) {
    return <ChartEmpty height={chartHeight} ariaLabel={ariaLabel} title={t("common.empty")} />;
  }

  const width = CHART_VIEW_WIDTH;
  const padding = CHART_PADDING;
  const rects = barRects(items, width, chartHeight, padding);
  const baseline = rects[0]!.baseline;
  const colors = chartColors(theme);
  const gridYs = gridPositions(chartHeight, padding);
  const labelIndices = sampledIndices(items.length);

  return (
    <Box
      sx={{
        width: "100%",
        minWidth: 0,
        maxWidth: "100%",
        borderRadius: 2,
        overflow: "hidden",
        bgcolor: "background.paper",
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${chartHeight}`}
        width="100%"
        height={chartHeight}
        role="img"
        aria-label={ariaLabel}
        style={{ display: "block", maxWidth: "100%" }}
        data-chart="bar"
      >
        {gridYs.map((y, index) => (
          <line
            key={`grid-${index}`}
            x1={padding}
            x2={width - padding}
            y1={y}
            y2={y}
            stroke={theme.palette.divider}
            strokeWidth={1}
          />
        ))}
        <line
          data-baseline="true"
          x1={padding}
          x2={width - padding}
          y1={baseline}
          y2={baseline}
          stroke={theme.palette.text.secondary}
          strokeWidth={1.5}
        />
        {rects.map((rect, index) => {
          const item = items[index]!;
          return (
            <rect
              key={`${item.label}:${index}`}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx={Math.min(4, rect.width / 2)}
              fill={colors[index % colors.length]}
              data-value={rect.value}
            />
          );
        })}
        {labelIndices.map((index) => {
          const item = items[index]!;
          return (
            <text
              key={`label-${index}`}
              x={slotCenterX(index, items.length, width, padding)}
              y={chartHeight - 10}
              textAnchor="middle"
              fontSize={11}
              fill={theme.palette.text.secondary}
            >
              {item.label}
            </text>
          );
        })}
      </svg>
    </Box>
  );
}

export function PieChart({ slices, size = 240, ariaLabel }: PieChartProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const diameter = normalizeSize(size);
  const layouts = pieSliceLayouts(slices);

  if (layouts.length === 0) {
    return <ChartEmpty height={diameter} ariaLabel={ariaLabel} title={t("common.empty")} />;
  }

  const colors = chartColors(theme);
  const center = diameter / 2;
  const radius = Math.max(1, center - 4);

  return (
    <Box
      sx={{
        width: "100%",
        minWidth: 0,
        maxWidth: "100%",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 2,
        borderRadius: 2,
        bgcolor: "background.paper",
      }}
    >
      <Box sx={{ width: diameter, maxWidth: "100%", flex: "0 1 auto", minWidth: 0 }}>
        <svg
          viewBox={`0 0 ${diameter} ${diameter}`}
          width="100%"
          height={diameter}
          role="img"
          aria-label={ariaLabel}
          style={{ display: "block", maxWidth: "100%" }}
          data-chart="pie"
        >
          {layouts.map((slice, index) => (
            <path
              key={`${slice.label}:${index}`}
              d={pieArcPath(center, center, radius, slice.startAngle, slice.endAngle)}
              fill={colors[index % colors.length]}
              stroke={theme.palette.background.paper}
              strokeWidth={2}
            />
          ))}
        </svg>
      </Box>
      <ChartLegend
        items={layouts.map((slice, index) => ({
          label: slice.label,
          color: colors[index % colors.length]!,
        }))}
      />
    </Box>
  );
}
