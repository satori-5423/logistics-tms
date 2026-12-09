import { createTheme, type Theme } from "@mui/material/styles";

export type ThemeMode = "light" | "dark";

const fontFamily =
  '"Inter", "Noto Sans SC", "Noto Sans JP", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export const spacingTokens = {
  unit: 8,
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radiusTokens = {
  sm: 6,
  md: 10,
  lg: 16,
} as const;

export interface ThemeColors {
  backgroundDefault: string;
  backgroundPaper: string;
  primary: string;
  primaryLight: string;
  primaryDark: string;
  secondary: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  textPrimary: string;
  textSecondary: string;
  divider: string;
  border: string;
}

export interface DesignTokens {
  mode: ThemeMode;
  colors: ThemeColors;
  spacing: typeof spacingTokens;
  radii: typeof radiusTokens;
  typography: { fontFamily: string };
}

export const designTokens: Record<ThemeMode, DesignTokens> = {
  light: {
    mode: "light",
    colors: {
      backgroundDefault: "#f4f6f9",
      backgroundPaper: "#ffffff",
      primary: "#1f4e8c",
      primaryLight: "#4a7ab8",
      primaryDark: "#123763",
      secondary: "#00695c",
      success: "#2e7d32",
      warning: "#b45309",
      error: "#c62828",
      info: "#01579b",
      textPrimary: "#1b1f24",
      textSecondary: "#4f555d",
      divider: "rgba(0, 0, 0, 0.12)",
      border: "rgba(0, 0, 0, 0.12)",
    },
    spacing: spacingTokens,
    radii: radiusTokens,
    typography: { fontFamily },
  },
  dark: {
    mode: "dark",
    colors: {
      backgroundDefault: "#121417",
      backgroundPaper: "#1b1f24",
      primary: "#8ab4f8",
      primaryLight: "#aecbfa",
      primaryDark: "#5f8dd6",
      secondary: "#4db6ac",
      success: "#81c995",
      warning: "#fdd663",
      error: "#f28b82",
      info: "#8ab4f8",
      textPrimary: "#f4f6f9",
      textSecondary: "#bdc1c6",
      divider: "rgba(255, 255, 255, 0.14)",
      border: "rgba(255, 255, 255, 0.14)",
    },
    spacing: spacingTokens,
    radii: radiusTokens,
    typography: { fontFamily },
  },
};

export function createAppTheme(mode: ThemeMode): Theme {
  const tokens = designTokens[mode];
  return createTheme({
    palette: {
      mode,
      primary: {
        main: tokens.colors.primary,
        light: tokens.colors.primaryLight,
        dark: tokens.colors.primaryDark,
      },
      secondary: { main: tokens.colors.secondary },
      background: {
        default: tokens.colors.backgroundDefault,
        paper: tokens.colors.backgroundPaper,
      },
      text: {
        primary: tokens.colors.textPrimary,
        secondary: tokens.colors.textSecondary,
      },
      divider: tokens.colors.divider,
      success: { main: tokens.colors.success },
      warning: { main: tokens.colors.warning },
      error: { main: tokens.colors.error },
      info: { main: tokens.colors.info },
    },
    spacing: tokens.spacing.unit,
    shape: { borderRadius: tokens.radii.md },
    typography: {
      fontFamily: tokens.typography.fontFamily,
      h4: { fontWeight: 600 },
      h6: { fontWeight: 600 },
      button: { textTransform: "none", fontWeight: 600 },
    },
    components: {
      MuiAppBar: {
        styleOverrides: {
          root: { boxShadow: "none", borderBottom: `1px solid ${tokens.colors.divider}` },
        },
      },
      MuiPaper: {
        styleOverrides: { root: { backgroundImage: "none" } },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { border: `1px solid ${tokens.colors.border}` } },
      },
      MuiButton: { defaultProps: { disableElevation: true } },
      MuiButtonBase: {
        styleOverrides: {
          root: {
            "&.Mui-focusVisible": {
              outline: `2px solid ${tokens.colors.primary}`,
              outlineOffset: 2,
            },
          },
        },
      },
      MuiTableCell: { styleOverrides: { head: { fontWeight: 600 } } },
    },
  });
}

/**
 * The default light theme. Use `createAppTheme("dark")` when an app adds a
 * theme switch; this export stays for backwards compatibility.
 */
export const theme = createAppTheme("light");
