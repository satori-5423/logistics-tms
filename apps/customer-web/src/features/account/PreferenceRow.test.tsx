import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import PreferenceRow from "./PreferenceRow.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        account: {
          inApp: "In-app",
          email: "Email",
          saving: "Saving...",
          toggleInApp: "{{event}}: in-app notifications",
          toggleEmail: "{{event}}: email notifications",
        },
        actions: { save: "Save" },
      },
    },
  },
  initAsync: false,
});

function renderRow(): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <PreferenceRow
        typeLabel="Shipment delivered"
        draft={{ in_app: true, email: false }}
        saving={false}
        dirty={false}
        onToggle={() => undefined}
        onSave={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("PreferenceRow accessibility", () => {
  it("names the in-app and email switches after the event type", () => {
    const html = renderRow();
    expect(html).toContain('aria-label="Shipment delivered: in-app notifications"');
    expect(html).toContain('aria-label="Shipment delivered: email notifications"');
  });
});
