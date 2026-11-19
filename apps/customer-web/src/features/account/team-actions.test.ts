import { describe, expect, it } from "vitest";
import type { CustomerTeamUser } from "@logistics/api-client";
import { teamUserActions } from "./team-actions.ts";

const currentUserId = "99999999-0000-4000-8000-000000000009";

function user(overrides: Partial<CustomerTeamUser> = {}): CustomerTeamUser {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    username: "member",
    email: "member@example.test",
    displayName: null,
    active: true,
    customerAdmin: false,
    createdAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

const otherAdmin = user({
  id: "22222222-3333-4444-5555-666666666666",
  username: "other-admin",
  customerAdmin: true,
});

describe("teamUserActions", () => {
  it("lets an admin manage a member", () => {
    const member = user();
    expect(teamUserActions(member, [otherAdmin, member], currentUserId)).toEqual({
      makeAdmin: true,
      removeAdmin: false,
      activate: false,
      deactivate: true,
      removeAdminBlocked: null,
      deactivateBlocked: null,
    });
  });

  it("protects the last active administrator", () => {
    const lastAdmin = user({ customerAdmin: true });
    expect(teamUserActions(lastAdmin, [lastAdmin], currentUserId)).toMatchObject({
      removeAdmin: false,
      deactivate: false,
      removeAdminBlocked: "lastAdmin",
      deactivateBlocked: "lastAdmin",
    });
  });

  it("allows demoting an admin when another active admin remains", () => {
    expect(teamUserActions(otherAdmin, [otherAdmin, user({ customerAdmin: true })], currentUserId)).toMatchObject({
      removeAdmin: true,
      deactivate: true,
      removeAdminBlocked: null,
      deactivateBlocked: null,
    });
  });

  it("never offers self-deactivation", () => {
    const self = user({ id: currentUserId });
    expect(teamUserActions(self, [otherAdmin, self], currentUserId)).toMatchObject({
      deactivate: false,
      deactivateBlocked: "self",
    });
  });

  it("offers activation for inactive members", () => {
    const inactive = user({ active: false });
    expect(teamUserActions(inactive, [otherAdmin, inactive], currentUserId)).toMatchObject({
      activate: true,
      deactivate: false,
      deactivateBlocked: null,
    });
  });
});
