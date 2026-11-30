import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import TimezoneSelect, {
  createTimezoneChangeHandler,
  ensureTimezoneOption,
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

function inputByLabel(html: string, label: string): string {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return inputs.find((input) => input.includes(`aria-label="${label}"`)) ?? "";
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

describe("ensureTimezoneOption", () => {
  it("puts an unknown current value first without disturbing the base order", () => {
    expect(ensureTimezoneOption(["UTC", "Asia/Shanghai"], "Asia/Calcutta")).toEqual([
      "Asia/Calcutta",
      "UTC",
      "Asia/Shanghai",
    ]);
  });

  it("keeps the base order when the value is already present", () => {
    expect(ensureTimezoneOption(["UTC", "Asia/Shanghai"], "Asia/Shanghai")).toEqual([
      "UTC",
      "Asia/Shanghai",
    ]);
  });

  it("leaves the list unchanged for an empty value", () => {
    expect(ensureTimezoneOption(["UTC", "Asia/Shanghai"], "")).toEqual(["UTC", "Asia/Shanghai"]);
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
    const input = inputByLabel(html, "Time zone");
    expect(input).toContain('value="Asia/Shanghai"');
    expect(html).toContain("Time zone");
    expect(html).toContain('role="combobox"');
  });

  it("keeps an alias value visible when it is not in the supported list", () => {
    const html = renderSelect(<TimezoneSelect value="Asia/Calcutta" onChange={() => undefined} />);
    const input = inputByLabel(html, "Time zone");
    expect(input).toContain('value="Asia/Calcutta"');
    expect(ensureTimezoneOption(["UTC"], "Asia/Calcutta")[0]).toBe("Asia/Calcutta");
  });

  it("supports a custom accessible label and disabled state", () => {
    const html = renderSelect(
      <TimezoneSelect value="" onChange={() => undefined} ariaLabel="Timezone selector" disabled />,
    );
    expect(inputByLabel(html, "Timezone selector")).not.toBe("");
    expect(html).toMatch(/disabled/);
  });
});
