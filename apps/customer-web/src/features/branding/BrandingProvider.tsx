import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth.tsx";
import {
  applyBrandTitle,
  brandingTheme,
  DEFAULT_BRANDING,
  normalizeBranding,
  type Branding,
} from "./branding.ts";

export const BRANDING_QUERY_KEY = ["public", "branding"] as const;
export const BRANDING_RETRY_INTERVAL_MS = 60_000;

export interface BrandingContextValue {
  branding: Branding;
}

export const BrandingContext = createContext<BrandingContextValue>({ branding: DEFAULT_BRANDING });

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}

/**
 * Loads public tenant branding once per session and applies it to the document
 * title and MUI theme. Loading and failures fall back to the default brand so
 * sign-in and public tracking never block.
 */
export default function BrandingProvider({ children }: { children: ReactNode }) {
  const { api } = useAuth();
  const query = useQuery({
    queryKey: BRANDING_QUERY_KEY,
    queryFn: () => api.branding(),
    retry: false,
    staleTime: 5 * 60_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    // Failed loads fall back to the default brand and are retried periodically.
    refetchInterval: (query) =>
      query.state.status === "error" ? BRANDING_RETRY_INTERVAL_MS : false,
  });

  const branding = useMemo(() => normalizeBranding(query.data), [query.data]);
  const theme = useMemo(() => brandingTheme(branding.primaryColor), [branding.primaryColor]);

  useEffect(() => {
    applyBrandTitle(document, branding.brandName);
  }, [branding.brandName]);

  const value = useMemo(() => ({ branding }), [branding]);

  return (
    <BrandingContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </BrandingContext.Provider>
  );
}
