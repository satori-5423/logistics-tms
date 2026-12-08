import type { ReactNode } from "react";
import { Stack, Typography } from "@mui/material";

export default function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack spacing={0.25}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      {children}
    </Stack>
  );
}
