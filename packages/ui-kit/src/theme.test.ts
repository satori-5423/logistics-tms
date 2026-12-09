import { describe, expect, it } from "vitest";
import { theme } from "./theme.ts";

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

const surfaces = [theme.palette.background.default, theme.palette.background.paper];
const colors = ["primary", "secondary", "success", "warning", "error", "info"] as const;

describe("theme contrast", () => {
  it.each(colors)("%s meets WCAG AA for normal text on app surfaces", (key) => {
    const color = theme.palette[key].main;
    for (const surface of surfaces) {
      expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
