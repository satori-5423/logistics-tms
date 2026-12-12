import type { ReactNode } from "react";
import { Box, Card, CardContent, Stack, Typography } from "@mui/material";
import { LanguageSwitcher } from "@logistics/ui-kit";
import BrandMark from "../features/branding/BrandMark.tsx";
import { useBranding } from "../features/branding/BrandingProvider.tsx";

export interface AuthFrameProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

/** Centered card shared by the sign-in, registration and password pages. */
export default function AuthFrame({ title, subtitle, children }: AuthFrameProps) {
  const { branding } = useBranding();
  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Card sx={{ width: 420, maxWidth: "calc(100vw - 32px)" }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
          <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 2.5 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <BrandMark size="large" variant="subtitle1" />
            </Box>
            <LanguageSwitcher />
          </Stack>
          <Typography variant="h5" gutterBottom>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {subtitle}
          </Typography>
          {children}
          {branding.supportNote ? (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 3 }}>
              {branding.supportNote}
            </Typography>
          ) : null}
        </CardContent>
      </Card>
    </Box>
  );
}
