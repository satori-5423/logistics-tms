import { renderToStaticMarkup } from "react-dom/server";
import { useTheme } from "@mui/material";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicBranding } from "@logistics/api-client";
import { theme as baseTheme } from "@logistics/ui-kit";
import BrandingProvider, {
  BRANDING_QUERY_KEY,
  BRANDING_RETRY_INTERVAL_MS,
  useBranding,
} from "./BrandingProvider.tsx";

const mocks = vi.hoisted(() => ({
  branding: vi.fn(),
  state: {
    result: { data: undefined } as {
      data?: PublicBranding;
      isError?: boolean;
      error?: unknown;
    },
    options: null as
      | {
          queryKey?: readonly unknown[];
          queryFn?: () => Promise<PublicBranding>;
          retry?: boolean;
          staleTime?: number;
          gcTime?: number;
          refetchOnWindowFocus?: boolean;
          refetchInterval?:
            | number
            | false
            | ((query: { state: { status: string } }) => number | false | undefined);
        }
      | null,
  },
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: { branding: mocks.branding } }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    mocks.state.options = options as typeof mocks.state.options;
    return mocks.state.result;
  },
}));

function Probe() {
  const { branding } = useBranding();
  const theme = useTheme();
  return (
    <div>
      <span>{`brand:${branding.brandName}`}</span>
      <span>{`color:${theme.palette.primary.main}`}</span>
      <span>{`logo:${branding.logoUrl ?? "none"}`}</span>
      <span>{`note:${branding.supportNote ?? "none"}`}</span>
    </div>
  );
}

function render() {
  return renderToStaticMarkup(
    <BrandingProvider>
      <Probe />
    </BrandingProvider>,
  );
}

beforeEach(() => {
  mocks.branding.mockReset();
  mocks.state.options = null;
});

describe("BrandingProvider", () => {
  it("applies loaded branding, logo and primary color", () => {
    mocks.state.result = {
      data: {
        tenantSlug: "acme",
        brandName: "Acme Freight",
        logoUrl: "https://cdn.example.com/logo.svg",
        primaryColor: "#ff6600",
        supportNote: "Support: 400-000",
      },
    };
    const html = render();
    expect(html).toContain("brand:Acme Freight");
    expect(html).toContain("color:#ff6600");
    expect(html).toContain("logo:https://cdn.example.com/logo.svg");
    expect(html).toContain("note:Support: 400-000");
  });

  it("falls back to the default brand without blocking children when loading fails", () => {
    mocks.state.result = {
      data: undefined,
      isError: true,
      error: new Error("network"),
    };
    const html = render();
    expect(html).toContain("brand:Logistics TMS");
    expect(html).not.toContain("Support:");
    expect(html).toContain(`color:${baseTheme.palette.primary.main}`);
    expect(html).toContain("logo:none");
    expect(html).toContain("note:none");
  });

  it("drops unsafe logo and color values", () => {
    mocks.state.result = {
      data: {
        tenantSlug: "acme",
        brandName: "Acme Freight",
        logoUrl: "javascript:alert(1)",
        primaryColor: "red",
        supportNote: null,
      },
    };
    const html = render();
    expect(html).toContain("Acme Freight");
    expect(html).toContain("logo:none");
    expect(html).not.toContain("javascript:alert");
    expect(html).toContain(`color:${baseTheme.palette.primary.main}`);
  });

  it("queries public branding without caching failures for long", async () => {
    const payload: PublicBranding = {
      tenantSlug: "acme",
      brandName: "Acme Freight",
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    };
    mocks.branding.mockResolvedValue(payload);
    mocks.state.result = { data: payload };
    render();
    expect(mocks.state.options).not.toBeNull();
    expect(mocks.state.options?.queryKey).toEqual(BRANDING_QUERY_KEY);
    expect(mocks.state.options?.retry).toBe(false);
    expect(mocks.state.options?.staleTime).toBeLessThanOrEqual(5 * 60_000);
    expect(mocks.state.options?.gcTime).toBeLessThanOrEqual(60_000);
    const interval = mocks.state.options?.refetchInterval;
    expect(typeof interval).toBe("function");
    if (typeof interval === "function") {
      expect(interval({ state: { status: "error" } })).toBe(BRANDING_RETRY_INTERVAL_MS);
      expect(interval({ state: { status: "success" } })).toBe(false);
    }
    await expect(mocks.state.options?.queryFn?.()).resolves.toEqual(payload);
    expect(mocks.branding).toHaveBeenCalledTimes(1);
  });
});
