import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandingContext } from "./BrandingProvider.tsx";
import BrandMark from "./BrandMark.tsx";

function render(logoUrl: string | null, brandName = "Acme Freight") {
  return renderToStaticMarkup(
    <BrandingContext.Provider
      value={{
        branding: {
          tenantSlug: "acme",
          brandName,
          logoUrl,
          primaryColor: null,
          supportNote: null,
        },
      }}
    >
      <BrandMark size="large" />
    </BrandingContext.Provider>,
  );
}

describe("BrandMark", () => {
  it("shows the validated logo and brand name", () => {
    const html = render("https://cdn.example.com/logo.svg");
    expect(html).toContain('<img');
    expect(html).toContain('src="https://cdn.example.com/logo.svg"');
    expect(html).toContain('alt="Acme Freight"');
    expect(html).toContain("Acme Freight");
    const relative = render("/icon.svg");
    expect(relative).toContain('src="/icon.svg"');
  });

  it("does not render unsafe logo URLs", () => {
    for (const url of ["javascript:alert(1)", "data:image/svg+xml,x", "//evil.example/a.svg"]) {
      const html = render(url);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("evil.example");
      expect(html).toContain("Acme Freight");
    }
  });

  it("shows only the default text brand when there is no logo", () => {
    const html = render(null);
    expect(html).not.toContain("<img");
    expect(html).toContain("Acme Freight");
  });
});
