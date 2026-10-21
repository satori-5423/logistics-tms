import type { ReactNode } from "react";
import { Box, Card, CardContent, Stack, Typography } from "@mui/material";
import { LanguageSwitcher } from "@logistics/ui-kit";

export interface AuthFrameProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

/** Centered card shared by the sign-in, registration and password pages. */
export default function AuthFrame({ title, subtitle, children }: AuthFrameProps) {
  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: "background.default", p: 2 }}>
      <Card sx={{ width: 420, maxWidth: "calc(100vw - 32px)" }}>
        <CardContent sx={{ p: 4 }}>
          <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 3 }}>
            <Box sx={{ flexGrow: 1 }}>
              <Typography variant="h5" gutterBottom>
                {title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {subtitle}
              </Typography>
            </Box>
            <LanguageSwitcher />
          </Stack>
          {children}
        </CardContent>
      </Card>
    </Box>
  );
}
