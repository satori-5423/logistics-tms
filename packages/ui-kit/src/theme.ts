import { createTheme } from "@mui/material/styles";

/**
 * Material Design theme shared by both web apps. Keep tokens here so that the
 * UI kit agent can evolve the look without touching feature code.
 */
export const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#1f4e8c", light: "#4a7ab8", dark: "#123763" },
    secondary: { main: "#00695c" },
    background: { default: "#f4f6f9", paper: "#ffffff" },
    success: { main: "#2e7d32" },
    warning: { main: "#b45309" },
    error: { main: "#c62828" },
    info: { main: "#01579b" },
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily:
      '"Inter", "Noto Sans SC", "Noto Sans JP", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    h4: { fontWeight: 600 },
    h6: { fontWeight: 600 },
    button: { textTransform: "none", fontWeight: 600 },
  },
  components: {
    MuiAppBar: {
      styleOverrides: {
        root: { boxShadow: "none", borderBottom: "1px solid rgba(0,0,0,0.08)" },
      },
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: "1px solid rgba(0,0,0,0.08)" } },
    },
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTableCell: { styleOverrides: { head: { fontWeight: 600 } } },
  },
});
