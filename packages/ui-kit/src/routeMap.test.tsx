import { ThemeProvider } from "@mui/material";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import RouteMap from "./RouteMap.tsx";
import { projectRoute, routeProgressAt } from "./routeMap.ts";
import { theme } from "./theme.ts";

const points = [
  { latitude: 0, longitude: 0 },
  { latitude: 0, longitude: 1 },
  { latitude: 1, longitude: 1 },
];

const labels = {
  emptyTitle: "No route",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  resetZoom: "Reset zoom",
};

function renderRouteMap(
  props: { progress?: number; progressLabel?: string; points?: typeof points } = {},
): string {
  return renderToStaticMarkup(
    <ThemeProvider theme={theme}>
      <RouteMap
        points={props.points ?? points}
        labels={labels}
        ariaLabel="Route"
        progress={props.progress}
        progressLabel={props.progressLabel}
      />
    </ThemeProvider>,
  );
}

function mainSvg(html: string): string {
  const match = html.match(/<svg[^>]*role="img"[^>]*>([\s\S]*?)<\/svg>/);
  if (!match) throw new Error("route map svg missing");
  return match[1]!;
}

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
}

function routePaths(svg: string): string[] {
  return svg.match(/<path\b[^>]*>/g) ?? [];
}

function progressMarker(svg: string): string {
  const match = svg.match(/<circle\b[^>]*\bdata-progress="[^"]*"[^>]*>/);
  if (!match) throw new Error("progress marker missing");
  return match[0];
}

describe("RouteMap replay progress", () => {
  it("keeps the existing single-color rendering when progress is omitted", () => {
    const html = renderRouteMap();
    const svg = mainSvg(html);
    const paths = routePaths(svg);
    expect(paths).toHaveLength(1);
    expect(attr(paths[0]!, "stroke")).toBe(theme.palette.primary.main);
    expect(svg).not.toContain("data-progress");
    expect(html).toContain("Zoom in");
    expect(html).toContain("Zoom out");
    expect(html).toContain("Reset zoom");
  });

  it("draws a muted full route, highlighted traveled path and interpolated marker", () => {
    const html = renderRouteMap({ progress: 0.5, progressLabel: "50% traveled" });
    const svg = mainSvg(html);
    const paths = routePaths(svg);
    expect(paths).toHaveLength(2);
    expect(attr(paths[0]!, "stroke")).toBe(theme.palette.text.disabled);
    expect(attr(paths[0]!, "d")).toContain("M");
    expect(attr(paths[1]!, "stroke")).toBe(theme.palette.primary.main);

    const projection = projectRoute(points, 640, 320, 28)!;
    const expected = routeProgressAt(projection.points, 0.5)!;
    expect(attr(paths[1]!, "d")).toBe(expected.path);

    const marker = progressMarker(svg);
    expect(attr(marker, "data-progress")).toBe("0.5");
    expect(attr(marker, "aria-label")).toBe("50% traveled");
    expect(attr(marker, "role")).toBe("img");
    expect(Number(attr(marker, "cx"))).toBeCloseTo(expected.point.x, 1);
    expect(Number(attr(marker, "cy"))).toBeCloseTo(expected.point.y, 1);
    expect(html).toContain("Zoom in");
  });

  it("omits the marker aria label when progressLabel is not provided", () => {
    const marker = progressMarker(mainSvg(renderRouteMap({ progress: 0.25 })));
    expect(attr(marker, "aria-label")).toBeUndefined();
    expect(attr(marker, "role")).toBeUndefined();
  });

  it("places the marker on the endpoints at 0 and 1 and clamps out-of-range values", () => {
    const projection = projectRoute(points, 640, 320, 28)!;
    const first = projection.points[0]!;
    const last = projection.points[projection.points.length - 1]!;

    const atZero = progressMarker(mainSvg(renderRouteMap({ progress: 0 })));
    expect(attr(atZero, "data-progress")).toBe("0");
    expect(Number(attr(atZero, "cx"))).toBeCloseTo(first.x, 1);
    expect(Number(attr(atZero, "cy"))).toBeCloseTo(first.y, 1);

    const atOne = progressMarker(mainSvg(renderRouteMap({ progress: 1 })));
    expect(attr(atOne, "data-progress")).toBe("1");
    expect(Number(attr(atOne, "cx"))).toBeCloseTo(last.x, 1);
    expect(Number(attr(atOne, "cy"))).toBeCloseTo(last.y, 1);

    const clampedHigh = progressMarker(mainSvg(renderRouteMap({ progress: 2 })));
    expect(attr(clampedHigh, "data-progress")).toBe("1");
    expect(Number(attr(clampedHigh, "cx"))).toBeCloseTo(last.x, 1);

    const clampedLow = progressMarker(mainSvg(renderRouteMap({ progress: -1 })));
    expect(attr(clampedLow, "data-progress")).toBe("0");
    expect(Number(attr(clampedLow, "cx"))).toBeCloseTo(first.x, 1);

    const nan = progressMarker(mainSvg(renderRouteMap({ progress: Number.NaN })));
    expect(attr(nan, "data-progress")).toBe("0");
    expect(Number(attr(nan, "cx"))).toBeCloseTo(first.x, 1);
  });

  it("keeps the empty state for zero or one valid point even when progress is supplied", () => {
    for (const emptyPoints of [[], [points[0]!]] as Array<typeof points>) {
      const html = renderRouteMap({
        points: emptyPoints,
        progress: 0.5,
        progressLabel: "50% traveled",
      });
      expect(html).toContain("No route");
      expect(html).not.toContain("data-progress");
      expect(html).not.toContain('aria-label="Route"');
    }
  });
});
