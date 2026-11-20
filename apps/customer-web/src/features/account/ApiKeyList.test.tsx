import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { CustomerApiKey } from "./api-keys.ts";
import ApiKeyList from "./ApiKeyList.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        account: {
          apiKeyRevoked: "Revoked",
          apiKeyCreatedAt: "Created",
          apiKeyLastUsed: "Last used",
          apiKeyNeverUsed: "Never used",
          rotateApiKey: "Rotate",
          revokeApiKey: "Revoke",
          rotateAria: "{{name}}: rotate key",
          revokeAria: "{{name}}: revoke key",
        },
      },
    },
  },
  initAsync: false,
});

const active: CustomerApiKey = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "Reporting job",
  prefix: "lgt_abc123",
  roles: ["customer"],
  createdAt: "2026-12-12T00:00:00.000Z",
  lastUsedAt: null,
  revokedAt: null,
};

const revoked: CustomerApiKey = {
  ...active,
  id: "22222222-3333-4444-5555-666666666666",
  name: "Old job",
  revokedAt: "2026-12-12T01:00:00.000Z",
};

function render(items: CustomerApiKey[]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ApiKeyList
        items={items}
        busy={false}
        onRotate={() => undefined}
        onRevoke={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("ApiKeyList", () => {
  it("offers rotate and revoke for active keys", () => {
    const html = render([active]);
    expect(html).toContain("Rotate");
    expect(html).toContain("Revoke");
    expect(html).toContain('aria-label="Reporting job: rotate key"');
  });

  it("hides the actions for revoked keys", () => {
    const html = render([revoked]);
    expect(html).toContain("Revoked");
    expect(html).not.toContain(">Revoke<");
    expect(html).not.toContain(">Rotate<");
  });
});
