import { Box, Stack, Typography } from "@mui/material";
import { useBranding } from "./BrandingProvider.tsx";
import { sanitizeLogoUrl } from "./branding.ts";

export interface BrandMarkProps {
  /** Large mark used on auth and public tracking pages; compact fits app bars. */
  size?: "compact" | "large";
  variant?: "subtitle1" | "h6";
  noWrap?: boolean;
}

export default function BrandMark({
  size = "compact",
  variant = "subtitle1",
  noWrap = false,
}: BrandMarkProps) {
  const { branding } = useBranding();
  const logoUrl = sanitizeLogoUrl(branding.logoUrl);
  const logoHeight = size === "large" ? 40 : 28;

  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
      {logoUrl ? (
        <Box
          component="img"
          src={logoUrl}
          alt={branding.brandName}
          sx={{
            height: logoHeight,
            width: "auto",
            maxWidth: size === "large" ? 140 : 96,
            objectFit: "contain",
            flexShrink: 0,
          }}
        />
      ) : null}
      <Typography
        variant={variant}
        noWrap={noWrap}
        sx={{ fontWeight: 600, overflowWrap: "anywhere", minWidth: 0 }}
      >
        {branding.brandName}
      </Typography>
    </Stack>
  );
}
