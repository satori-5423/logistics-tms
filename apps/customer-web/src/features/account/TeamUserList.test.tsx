import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { CustomerTeamUser } from "@logistics/api-client";
import TeamUserList from "./TeamUserList.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        account: {
          team: {
            empty: "No team users yet.",
            admin: "Admin",
            active: "Active",
            roleAdmin: "Admin",
            roleMember: "Member",
            statusActive: "Active",
            statusInactive: "Inactive",
            toggleAdmin: "{{username}}: administrator",
            toggleActive: "{{username}}: active",
          },
        },
      },
    },
  },
  initAsync: false,
});

const admin: CustomerTeamUser = {
  id: "11111111-2222-3333-4444-555555555555",
  username: "owner",
  email: "owner@example.test",
  displayName: "Owner",
  active: true,
  customerAdmin: true,
  createdAt: "2026-12-12T00:00:00.000Z",
};

const member: CustomerTeamUser = {
  id: "22222222-3333-4444-5555-666666666666",
  username: "member",
  email: "member@example.test",
  displayName: null,
  active: false,
  customerAdmin: false,
  createdAt: "2026-12-12T00:00:00.000Z",
};

function render(items: CustomerTeamUser[]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <TeamUserList
        items={items}
        busyId={null}
        onToggleAdmin={() => undefined}
        onToggleActive={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("TeamUserList", () => {
  it("shows an empty state when the customer has no team users", () => {
    expect(render([])).toContain("No team users yet.");
  });

  it("shows usernames, emails, roles and status", () => {
    const html = render([admin, member]);
    expect(html).toContain("owner");
    expect(html).toContain("owner@example.test");
    expect(html).toContain("Admin");
    expect(html).toContain("Member");
    expect(html).toContain("Inactive");
  });

  it("gives the role and status switches accessible names", () => {
    const html = render([admin]);
    expect(html).toContain('aria-label="owner: administrator"');
    expect(html).toContain('aria-label="owner: active"');
  });
});
