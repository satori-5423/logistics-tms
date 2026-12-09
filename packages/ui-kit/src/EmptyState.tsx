import type { ReactNode } from "react";
import { Box, Stack, Typography } from "@mui/material";

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  minHeight?: number;
}

export default function EmptyState({ title, description, action, icon, minHeight = 220 }: EmptyStateProps) {
  return (
    <Box sx={{ minHeight, display: "grid", placeItems: "center", p: 3, textAlign: "center" }}>
      <Stack spacing={1.5} alignItems="center">
        {icon ? (
          <Box sx={{ color: "text.disabled", display: "flex" }} aria-hidden="true">
            {icon}
          </Box>
        ) : null}
        <Typography variant="subtitle1" component="h2">
          {title}
        </Typography>
        {description ? (
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 420 }}>
            {description}
          </Typography>
        ) : null}
        {action}
      </Stack>
    </Box>
  );
}
