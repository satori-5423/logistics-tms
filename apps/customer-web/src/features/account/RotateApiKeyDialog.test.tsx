import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import RotateApiKeyDialog from "./RotateApiKeyDialog.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        account: {
          confirmRotateTitle: "Rotate API key?",
          confirmRotateBody:
            'Rotate "{{name}}"? The old key stops working immediately; update your integrations with the new token.',
          rotateApiKey: "Rotate",
        },
        actions: { cancel: "Cancel" },
      },
    },
  },
  initAsync: false,
});

describe("RotateApiKeyDialog", () => {
  it("warns that the old key stops working immediately", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <RotateApiKeyDialog
          name="Reporting job"
          busy={false}
          error={null}
          onClose={() => undefined}
          onConfirm={() => undefined}
          disablePortal
        />
      </I18nextProvider>,
    );
    expect(html).toContain("Rotate API key?");
    expect(html).toContain("Reporting job");
    expect(html).toContain("stops working immediately");
  });
});
