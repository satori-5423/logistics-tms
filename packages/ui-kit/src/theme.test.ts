import { describe, expect, it } from "vitest";
import {
  createAppTheme,
  designTokens,
  radiusTokens,
  spacingTokens,
  theme,
  type ThemeMode,
} from "./theme.ts";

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

const modes: ThemeMode[] = ["light", "dark"];
const semanticColors = ["primary", "secondary", "success", "warning", "error", "info"] as const;

describe.each(modes)("%s theme", (mode) => {
  const appTheme = createAppTheme(mode);
  const tokens = designTokens[mode];
  const surfaces = [tokens.colors.backgroundDefault, tokens.colors.backgroundPaper];

  it("maps the design tokens into the MUI palette and shape", () => {
    expect(appTheme.palette.mode).toBe(mode);
    expect(appTheme.palette.background.default).toBe(tokens.colors.backgroundDefault);
    expect(appTheme.palette.background.paper).toBe(tokens.colors.backgroundPaper);
    expect(appTheme.palette.primary.main).toBe(tokens.colors.primary);
    expect(appTheme.palette.text.primary).toBe(tokens.colors.textPrimary);
    expect(appTheme.palette.text.secondary).toBe(tokens.colors.textSecondary);
    expect(appTheme.palette.divider).toBe(tokens.colors.divider);
    expect(appTheme.shape.borderRadius).toBe(radiusTokens.md);
    expect(appTheme.spacing(1)).toBe(`${spacingTokens.unit}px`);
  });

  it.each(semanticColors)("%s text meets WCAG AA on both surfaces", (key) => {
    for (const surface of surfaces) {
      expect(contrast(tokens.colors[key], surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps primary and secondary text readable on both surfaces", () => {
    for (const surface of surfaces) {
      expect(contrast(tokens.colors.textPrimary, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens.colors.textSecondary, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("design tokens", () => {
  it("defines the same color groups in both modes", () => {
    expect(Object.keys(designTokens.dark.colors).sort()).toEqual(Object.keys(designTokens.light.colors).sort());
  });

  it("shares spacing and radius scales across modes", () => {
    expect(designTokens.light.spacing).toBe(spacingTokens);
    expect(designTokens.dark.spacing).toBe(spacingTokens);
    expect(designTokens.light.radii).toBe(radiusTokens);
    expect(designTokens.dark.radii).toBe(radiusTokens);
  });

  it("keeps the legacy theme export on the light palette", () => {
    expect(theme.palette.mode).toBe("light");
    expect(theme.palette.background.default).toBe(designTokens.light.colors.backgroundDefault);
  });
});
