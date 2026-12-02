import { Box, Typography } from "@mui/material";

export { ErrorBlock, LoadingBlock } from "@logistics/ui-kit";

export function EmptyBlock({ title }: { title: string }) {
  return (
    <Box sx={{ py: 6, textAlign: "center" }}>
      <Typography variant="body2" color="text.secondary">
        {title}
      </Typography>
    </Box>
  );
}
