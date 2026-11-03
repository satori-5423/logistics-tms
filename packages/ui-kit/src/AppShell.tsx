import { useState, type ReactNode } from "react";
import {
  AppBar,
  Box,
  Button,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Toolbar,
  Typography,
  Divider,
  Stack,
  Chip,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import LogoutIcon from "@mui/icons-material/Logout";
import MenuIcon from "@mui/icons-material/Menu";
import LanguageSwitcher from "./LanguageSwitcher.tsx";

export interface NavItem {
  key: string;
  label: string;
  path: string;
}

export interface AppShellProps {
  brand: string;
  navItems: NavItem[];
  activePath: string;
  onNavigate: (path: string) => void;
  userName: string;
  roleLabel?: string;
  logoutLabel: string;
  /** Accessible label for the mobile navigation toggle. Falls back to the brand. */
  menuLabel?: string;
  /** Optional skip link label; renders a keyboard shortcut to the main content. */
  skipToContentLabel?: string;
  onLogout: () => void;
  children: ReactNode;
}

const DRAWER_WIDTH = 236;

export default function AppShell({
  brand,
  navItems,
  activePath,
  onNavigate,
  userName,
  roleLabel,
  logoutLabel,
  menuLabel,
  skipToContentLabel,
  onLogout,
  children,
}: AppShellProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [mobileOpen, setMobileOpen] = useState(false);

  function navigate(path: string) {
    if (isMobile) setMobileOpen(false);
    onNavigate(path);
  }

  const drawerContent = (
    <>
      <Toolbar />
      <Box component="nav">
        <List sx={{ px: 1 }}>
          {navItems.map((item) => {
            const selected = activePath === item.path || activePath.startsWith(`${item.path}/`);
            return (
              <ListItemButton
                key={item.key}
                selected={selected}
                aria-current={selected ? "page" : undefined}
                onClick={() => navigate(item.path)}
                sx={{ borderRadius: 1, mb: 0.5 }}
              >
                <ListItemText primary={item.label} />
              </ListItemButton>
            );
          })}
        </List>
      </Box>
      <Box sx={{ flexGrow: 1 }} />
      <Divider />
      <Box sx={{ p: 2 }}>
        <Typography variant="caption" color="text.secondary" noWrap component="div">
          {userName}
        </Typography>
      </Box>
    </>
  );

  return (
    <Box sx={{ display: "flex", minHeight: "100vh", position: "relative" }}>
      {skipToContentLabel ? (
        <Box
          component="a"
          href="#main-content"
          sx={{
            position: "absolute",
            top: 8,
            left: 8,
            zIndex: (muiTheme) => muiTheme.zIndex.drawer + 2,
            transform: "translateY(-200%)",
            bgcolor: "background.paper",
            color: "text.primary",
            px: 2,
            py: 1,
            borderRadius: 1,
            boxShadow: 1,
            "&:focus-visible": { transform: "translateY(0)" },
          }}
        >
          {skipToContentLabel}
        </Box>
      ) : null}
      <AppBar
        position="fixed"
        sx={{
          zIndex: (muiTheme) => muiTheme.zIndex.drawer + 1,
          bgcolor: "background.paper",
          color: "text.primary",
        }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <IconButton
            edge="start"
            color="inherit"
            aria-label={menuLabel ?? brand}
            title={menuLabel ?? brand}
            aria-expanded={mobileOpen}
            aria-controls="app-navigation"
            onClick={() => setMobileOpen((open) => !open)}
            sx={{ display: { md: "none" } }}
          >
            <MenuIcon />
          </IconButton>
          <Typography
            variant="h6"
            noWrap
            sx={{ flexGrow: 1, minWidth: 0, letterSpacing: 0.5, fontSize: { xs: "1rem", sm: "1.25rem" } }}
          >
            {brand}
          </Typography>
          <Stack direction="row" spacing={{ xs: 1, sm: 2 }} alignItems="center">
            <LanguageSwitcher />
            {roleLabel ? (
              <Chip
                size="small"
                label={roleLabel}
                variant="outlined"
                sx={{ display: { xs: "none", md: "flex" } }}
              />
            ) : null}
            <Button
              size="small"
              startIcon={<LogoutIcon />}
              onClick={onLogout}
              aria-label={logoutLabel}
              title={logoutLabel}
              sx={{ minWidth: 0 }}
            >
              <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                {logoutLabel}
              </Box>
            </Button>
          </Stack>
        </Toolbar>
      </AppBar>
      {isMobile ? (
        <Drawer
          id="app-navigation"
          variant="temporary"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            [`& .MuiDrawer-paper`]: {
              width: `min(86vw, ${DRAWER_WIDTH}px)`,
              maxWidth: "100vw",
              boxSizing: "border-box",
            },
          }}
        >
          {drawerContent}
        </Drawer>
      ) : (
        <Drawer
          id="app-navigation"
          variant="permanent"
          sx={{
            width: DRAWER_WIDTH,
            flexShrink: 0,
            [`& .MuiDrawer-paper`]: { width: DRAWER_WIDTH, boxSizing: "border-box" },
          }}
        >
          {drawerContent}
        </Drawer>
      )}
      <Box
        component="main"
        id="main-content"
        tabIndex={-1}
        sx={{
          flexGrow: 1,
          p: { xs: 1.5, sm: 2, md: 3 },
          pt: { xs: 9, sm: 10, md: 11 },
          minWidth: 0,
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
