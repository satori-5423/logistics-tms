import type { ReactNode } from "react";
import { Box, Skeleton, Stack, Typography } from "@mui/material";

export interface PageProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** Show a full-width content skeleton instead of children during initial load. */
  loading?: boolean;
  /** Height of the content skeleton; defaults to 320. */
  loadingHeight?: number;
}

export default function Page({
  title,
  subtitle,
  actions,
  children,
  loading = false,
  loadingHeight = 320,
}: PageProps) {
  return (
    <Stack spacing={2} aria-busy={loading || undefined}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        alignItems="flex-start"
        spacing={2}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h1">
            {title}
          </Typography>
          {subtitle ? (
            <Typography variant="body2" color="text.secondary">
              {subtitle}
            </Typography>
          ) : null}
        </Box>
        {actions ? (
          <Box sx={{ flexShrink: 0, maxWidth: "100%", width: { xs: "100%", sm: "auto" } }}>{actions}</Box>
        ) : null}
      </Stack>
      {loading ? <Skeleton variant="rounded" height={loadingHeight} aria-hidden="true" /> : children}
    </Stack>
  );
}
