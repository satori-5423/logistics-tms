import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import {
  BarChart,
  LineChart,
  PieChart,
  barRects,
  chartValueRange,
  pieArcPath,
  pieSliceLayouts,
  projectLinePoints,
} from "./Charts.tsx";
import { createAppTheme } from "./theme.ts";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: { common: { empty: "No data" } } } },
  initAsync: false,
});

function render(node: React.ReactNode, mode: "light" | "dark" = "light"): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={createAppTheme(mode)}>{node}</ThemeProvider>
    </I18nextProvider>,
  );
}

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
}

describe("chartValueRange", () => {
  it("always includes the zero baseline", () => {
    expect(chartValueRange([-5, 10])).toEqual({ min: -5, max: 10 });
    expect(chartValueRange([2, 4])).toEqual({ min: 0, max: 4 });
    expect(chartValueRange([-4, -2])).toEqual({ min: -4, max: 0 });
  });

  it("handles empty and all-zero data", () => {
    expect(chartValueRange([])).toEqual({ min: 0, max: 1 });
    expect(chartValueRange([0, 0])).toEqual({ min: 0, max: 1 });
  });
});

describe("projectLinePoints", () => {
  it("maps values into the padded viewport", () => {
    const points = projectLinePoints([0, 10], { min: 0, max: 10 }, 640, 240, 32);
    expect(points).toHaveLength(2);
    expect(points[0]!.x).toBe(32);
    expect(points[1]!.x).toBe(608);
    expect(points[0]!.y).toBe(208);
    expect(points[1]!.y).toBe(32);
  });

  it("handles negative ranges", () => {
    const points = projectLinePoints([-10, 0, 10], { min: -10, max: 10 }, 640, 240, 32);
    expect(points[0]!.y).toBe(208);
    expect(points[1]!.y).toBe(120);
    expect(points[2]!.y).toBe(32);
  });
});

describe("barRects", () => {
  it("draws positive and negative bars from the zero baseline", () => {
    const rects = barRects([{ value: 10 }, { value: -10 }, { value: 0 }], 640, 240, 32);
    expect(rects).toHaveLength(3);
    expect(rects[0]!.baseline).toBeCloseTo(120);
    expect(rects[0]!.y).toBeLessThan(rects[0]!.baseline);
    expect(rects[0]!.y + rects[0]!.height).toBeCloseTo(rects[0]!.baseline);
    expect(rects[1]!.y).toBeCloseTo(rects[1]!.baseline);
    expect(rects[1]!.height).toBeGreaterThan(0);
    expect(rects[2]!.height).toBe(0);
  });

  it("returns no rects for no items", () => {
    expect(barRects([], 640, 240)).toEqual([]);
  });
});

describe("pieSliceLayouts", () => {
  it("ignores non-positive values and computes fractions", () => {
    expect(pieSliceLayouts([])).toEqual([]);
    expect(pieSliceLayouts([{ label: "Zero", value: 0 }, { label: "Neg", value: -1 }])).toEqual([]);

    const layouts = pieSliceLayouts([
      { label: "A", value: 3 },
      { label: "Zero", value: 0 },
      { label: "B", value: 1 },
    ]);
    expect(layouts.map((slice) => slice.label)).toEqual(["A", "B"]);
    expect(layouts[0]!.fraction).toBeCloseTo(0.75);
    expect(layouts[0]!.startAngle).toBeCloseTo(-Math.PI / 2);
    expect(layouts[layouts.length - 1]!.endAngle).toBeCloseTo(-Math.PI / 2 + Math.PI * 2);
  });
});

describe("pieArcPath", () => {
  it("handles partial and full circle arcs", () => {
    const partial = pieArcPath(100, 100, 80, -Math.PI / 2, 0);
    expect(partial).toContain("A 80.00 80.00 0 0 1");
    const full = pieArcPath(100, 100, 80, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2);
    expect(full.match(/A /g)?.length).toBe(2);
    expect(pieArcPath(100, 100, 80, 0, 0)).toBe("");
  });
});

describe("LineChart", () => {
  it("renders multiple series with theme palette colors and accessible name", () => {
    const light = createAppTheme("light");
    const html = render(
      <LineChart
        ariaLabel="Traffic"
        categories={["Jan", "Feb", "Mar"]}
        series={[
          { label: "Orders", values: [1, 2, 3] },
          { label: "Cost", values: [4, 5, 6] },
        ]}
      />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Traffic"');
    expect(html).toContain('data-chart="line"');
    const polylines = html.match(/<polyline\b[^>]*>/g) ?? [];
    expect(polylines).toHaveLength(2);
    expect(attr(polylines[0]!, "stroke")).toBe(light.palette.primary.main);
    expect(attr(polylines[1]!, "stroke")).toBe(light.palette.secondary.main);
    expect(html).toContain("Orders");
    expect(html).toContain("Cost");
    expect(html).toContain("Jan");
    expect(html).toContain("Mar");
    expect(html).toContain(`stroke="${light.palette.divider}"`);
    expect(html).toContain(`stroke="${light.palette.text.secondary}"`);
  });

  it("renders the empty state for empty series or fewer than two points", () => {
    const empty = render(<LineChart series={[]} ariaLabel="Empty" />);
    const single = render(
      <LineChart series={[{ label: "Only", values: [5] }]} ariaLabel="Empty" />,
    );
    for (const html of [empty, single]) {
      expect(html).toContain("No data");
      expect(html).toContain('role="img"');
      expect(html).toContain('aria-label="Empty"');
      expect(html).not.toContain("<polyline");
    }
  });

  it("uses the dark theme palette colors", () => {
    const dark = createAppTheme("dark");
    const html = render(
      <LineChart ariaLabel="Dark" series={[{ label: "Orders", values: [1, 2] }]} />,
      "dark",
    );
    const polyline = (html.match(/<polyline\b[^>]*>/) ?? [])[0]!;
    expect(attr(polyline, "stroke")).toBe(dark.palette.primary.main);
  });
});

describe("BarChart", () => {
  it("renders positive, zero and negative bars with a baseline and accessible name", () => {
    const light = createAppTheme("light");
    const html = render(
      <BarChart
        ariaLabel="Profit"
        items={[
          { label: "A", value: 10 },
          { label: "B", value: -5 },
          { label: "C", value: 0 },
        ]}
      />,
    );
    expect(html).toContain('data-chart="bar"');
    expect(html).toContain('aria-label="Profit"');
    expect(html).toContain('data-baseline="true"');
    expect(html).toContain(`stroke="${light.palette.text.secondary}"`);
    const bars = html.match(/<rect\b[^>]*data-value="[^"]*"[^>]*>/g) ?? [];
    expect(bars).toHaveLength(3);
    expect(attr(bars[0]!, "fill")).toBe(light.palette.primary.main);
    expect(Number(attr(bars[0]!, "height"))).toBeGreaterThan(0);
    expect(Number(attr(bars[1]!, "height"))).toBeGreaterThan(0);
    expect(Number(attr(bars[2]!, "height"))).toBe(0);
    expect(html).toContain(">A<");
    expect(html).toContain(">B<");
    expect(html).toContain(">C<");
  });

  it("renders the empty state for no items", () => {
    const html = render(<BarChart items={[]} ariaLabel="Empty" />);
    expect(html).toContain("No data");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Empty"');
    expect(html).not.toContain('data-chart="bar"');
  });
});

describe("PieChart", () => {
  it("ignores non-positive slices and renders slices with theme colors and legend", () => {
    const light = createAppTheme("light");
    const html = render(
      <PieChart
        ariaLabel="Share"
        slices={[
          { label: "A", value: 3 },
          { label: "Zero", value: 0 },
          { label: "B", value: 1 },
          { label: "Neg", value: -2 },
        ]}
      />,
    );
    expect(html).toContain('data-chart="pie"');
    expect(html).toContain('aria-label="Share"');
    const paths = html.match(/<path\b[^>]*>/g) ?? [];
    expect(paths).toHaveLength(2);
    expect(attr(paths[0]!, "fill")).toBe(light.palette.primary.main);
    expect(attr(paths[1]!, "fill")).toBe(light.palette.secondary.main);
    expect(html).toContain(">A<");
    expect(html).toContain(">B<");
    expect(html).not.toContain("Zero");
    expect(html).not.toContain("Neg");
  });

  it("renders a full circle for one positive slice", () => {
    const html = render(<PieChart ariaLabel="All" slices={[{ label: "A", value: 5 }]} />);
    const paths = html.match(/<path\b[^>]*>/g) ?? [];
    expect(paths).toHaveLength(1);
    expect(attr(paths[0]!, "d")?.match(/A /g)?.length).toBe(2);
  });

  it("renders the empty state for empty or all-zero slices", () => {
    for (const slices of [
      [],
      [
        { label: "Zero", value: 0 },
        { label: "Neg", value: -1 },
      ],
    ]) {
      const html = render(<PieChart ariaLabel="Empty" slices={slices} />);
      expect(html).toContain("No data");
      expect(html).toContain('role="img"');
      expect(html).toContain('aria-label="Empty"');
      expect(html).not.toContain('data-chart="pie"');
    }
  });
});
