import type { ReactNode } from "react";
import { Box, Card, CardContent, Skeleton, Stack, Typography } from "@mui/material";

export interface MetricCardProps {
  /** Short metric name shown above the value. */
  label: string;
  value: ReactNode;
  /** Optional supporting text, for example the data range. */
  hint?: string;
  /** Optional leading icon; the card keeps the icon in a tinted square. */
  icon?: ReactNode;
  loading?: boolean;
}

export default function MetricCard({ label, value, hint, icon, loading }: MetricCardProps) {
  return (
    <Card sx={{ height: "100%" }} aria-busy={loading || undefined}>
      <CardContent>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          {icon ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                p: 1,
                borderRadius: 2,
                color: "primary.main",
                bgcolor: "action.hover",
              }}
            >
              {icon}
            </Box>
          ) : null}
          <Box sx={{ minWidth: 0, flexGrow: 1 }}>
            <Typography variant="body2" color="text.secondary" noWrap>
              {label}
            </Typography>
            {loading ? (
              <Skeleton width={80} height={48} />
            ) : (
              <Typography variant="h4" sx={{ mt: 0.5 }}>
                {value}
              </Typography>
            )}
            {hint ? (
              loading ? (
                <Skeleton width={120} height={16} />
              ) : (
                <Typography variant="caption" color="text.secondary">
                  {hint}
                </Typography>
              )
            ) : null}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
