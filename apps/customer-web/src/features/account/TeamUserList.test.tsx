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
            roleAdmin: "Admin",
            roleMember: "Member",
            statusActive: "Active",
            statusInactive: "Inactive",
            makeAdmin: "Make admin",
            removeAdmin: "Remove admin",
            deactivate: "Deactivate",
            activate: "Activate",
            lastAdminHint: "At least one active administrator is required.",
            selfDeactivateHint: "You cannot deactivate your own account.",
            makeAdminAria: "{{username}}: make administrator",
            removeAdminAria: "{{username}}: remove administrator",
            deactivateAria: "{{username}}: deactivate account",
            activateAria: "{{username}}: activate account",
          },
        },
      },
    },
  },
  initAsync: false,
});

const currentUserId = "99999999-0000-4000-8000-000000000009";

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
        currentUserId={currentUserId}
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

  it("shows chips for role and status plus explicit action buttons", () => {
    const html = render([admin, member]);
    expect(html).toContain("Admin");
    expect(html).toContain("Member");
    expect(html).toContain("Inactive");
    expect(html).toContain("Remove admin");
    expect(html).toContain("Deactivate");
    expect(html).toContain("Make admin");
    expect(html).toContain("Activate");
  });

  it("gives the action buttons accessible names scoped to the user", () => {
    const html = render([admin]);
    expect(html).toContain('aria-label="owner: remove administrator"');
    expect(html).toContain('aria-label="owner: deactivate account"');
  });

  it("disables both destructive actions for the last active administrator", () => {
    const html = render([admin]);
    expect(html.match(/<button[^>]*disabled[^>]*>/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
