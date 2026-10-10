import type { ReactNode } from "react";
import {
  AppBar,
  Box,
  Button,
  Drawer,
  List,
  ListItemButton,
  ListItemText,
  Toolbar,
  Typography,
  Divider,
  Stack,
  Chip,
} from "@mui/material";
import LogoutIcon from "@mui/icons-material/Logout";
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
  onLogout,
  children,
}: AppShellProps) {
  return (
    <Box sx={{ display: "flex", minHeight: "100vh" }}>
      <AppBar
        position="fixed"
        sx={{
          zIndex: (muiTheme) => muiTheme.zIndex.drawer + 1,
          bgcolor: "background.paper",
          color: "text.primary",
        }}
      >
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow: 1, letterSpacing: 0.5 }}>
            {brand}
          </Typography>
          <Stack direction="row" spacing={2} alignItems="center">
            <LanguageSwitcher />
            {roleLabel ? <Chip size="small" label={roleLabel} variant="outlined" /> : null}
            <Typography variant="body2" color="text.secondary">
              {userName}
            </Typography>
            <Button size="small" startIcon={<LogoutIcon />} onClick={onLogout}>
              {logoutLabel}
            </Button>
          </Stack>
        </Toolbar>
      </AppBar>
      <Drawer
        variant="permanent"
        sx={{
          width: DRAWER_WIDTH,
          flexShrink: 0,
          [`& .MuiDrawer-paper`]: { width: DRAWER_WIDTH, boxSizing: "border-box" },
        }}
      >
        <Toolbar />
        <List sx={{ px: 1 }}>
          {navItems.map((item) => (
            <ListItemButton
              key={item.key}
              selected={activePath === item.path || activePath.startsWith(`${item.path}/`)}
              onClick={() => onNavigate(item.path)}
              sx={{ borderRadius: 1, mb: 0.5 }}
            >
              <ListItemText primary={item.label} />
            </ListItemButton>
          ))}
        </List>
        <Box sx={{ flexGrow: 1 }} />
        <Divider />
        <Box sx={{ p: 2 }}>
          <Typography variant="caption" color="text.secondary">
            {userName}
          </Typography>
        </Box>
      </Drawer>
      <Box component="main" sx={{ flexGrow: 1, p: 3, pt: 11, minWidth: 0 }}>
        {children}
      </Box>
    </Box>
  );
}
