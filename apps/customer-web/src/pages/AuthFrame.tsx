import type { ReactNode } from "react";
import { Box, Card, CardContent, Typography } from "@mui/material";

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
          <Typography variant="h5" gutterBottom>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {subtitle}
          </Typography>
          {children}
        </CardContent>
      </Card>
    </Box>
  );
}
