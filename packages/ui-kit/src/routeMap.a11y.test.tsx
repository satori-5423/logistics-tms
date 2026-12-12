import { ThemeProvider } from "@mui/material";
import { createInstance } from "i18next";
import type { ReactElement } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import RouteMap from "./RouteMap.tsx";
import { theme } from "./theme.ts";
import { auditElement, type A11yViolation } from "./testing/a11y.ts";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: {} } },
  initAsync: false,
});

function withProviders(node: ReactElement): ReactElement {
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider theme={theme}>{node}</ThemeProvider>
    </I18nextProvider>
  );
}

function summarize(violations: A11yViolation[]) {
  return violations.map((violation) => ({
    id: violation.id,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.html),
  }));
}

const points = [
  { latitude: 31.2, longitude: 121.5 },
  { latitude: 30.2, longitude: 120.1 },
  { latitude: 39.9, longitude: 116.4 },
];

const labels = {
  emptyTitle: "No route",
  emptyDescription: "No tracking points yet",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  resetZoom: "Reset zoom",
  start: "Start",
  end: "End",
};

async function expectAccessible(node: ReactElement): Promise<void> {
  const violations = await auditElement(withProviders(node));
  expect(summarize(violations)).toEqual([]);
}

describe("RouteMap accessibility", () => {
  it("renders an accessible route map with controls", async () => {
    await expectAccessible(
      <RouteMap
        points={points}
        labels={labels}
        ariaLabel="Route from Shanghai to Beijing"
        progress={0.5}
        progressLabel="50% traveled"
      />,
    );
  });

  it("renders an accessible empty state", async () => {
    await expectAccessible(<RouteMap points={[]} labels={labels} ariaLabel="Empty route" />);
  });
});
