import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import TimezoneSelect, {
  createTimezoneChangeHandler,
  getTimezoneOptions,
} from "./TimezoneSelect.tsx";
import { uiKitResources } from "./resources.ts";
import { theme } from "./theme.ts";

const resources = Object.fromEntries(
  Object.entries(uiKitResources).map(([language, bundle]) => [language, { translation: bundle }]),
);
const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources,
  initAsync: false,
});

function renderSelect(element: ReactElement): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={theme}>{element}</ThemeProvider>
    </I18nextProvider>,
  );
}

describe("getTimezoneOptions", () => {
  it("returns sorted unique IANA zones with UTC", () => {
    const options = getTimezoneOptions();
    expect(options).toContain("UTC");
    expect(options).toContain("Asia/Shanghai");
    expect(new Set(options).size).toBe(options.length);
    expect([...options].sort()).toEqual(options);
  });
});

describe("createTimezoneChangeHandler", () => {
  it("forwards a selected value and ignores clearing", () => {
    const onChange = vi.fn();
    const handle = createTimezoneChangeHandler(onChange);
    handle("Asia/Shanghai");
    handle(null);
    handle("");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("Asia/Shanghai");
  });
});

describe("TimezoneSelect", () => {
  it("renders the current value, label and accessible name", () => {
    const html = renderSelect(<TimezoneSelect value="Asia/Shanghai" onChange={() => undefined} />);
    expect(html).toContain("Asia/Shanghai");
    expect(html).toContain("Time zone");
    expect(html).toContain('aria-label="Time zone"');
  });

  it("supports a custom accessible label and disabled state", () => {
    const html = renderSelect(
      <TimezoneSelect value="" onChange={() => undefined} ariaLabel="Timezone selector" disabled />,
    );
    expect(html).toContain('aria-label="Timezone selector"');
    expect(html).toMatch(/disabled/);
  });
});
