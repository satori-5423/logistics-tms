import { describe, expect, it } from "vitest";
import {
  EMPTY_TEAM_USER_FORM,
  teamUserCreateInput,
  teamUserIssues,
  teamUserIssuesValid,
  type TeamUserForm,
} from "./team-users.ts";

function form(overrides: Partial<TeamUserForm> = {}): TeamUserForm {
  return {
    username: "teammate",
    email: "teammate@example.test",
    password: "password123",
    displayName: "Team Mate",
    customerAdmin: false,
    ...overrides,
  };
}

describe("teamUserIssues", () => {
  it("flags every missing required field", () => {
    const issues = teamUserIssues(EMPTY_TEAM_USER_FORM);
    expect(issues.username).toBe("required");
    expect(issues.email).toBe("required");
    expect(issues.password).toBe("required");
    expect(teamUserIssuesValid(issues)).toBe(false);
  });

  it("validates username rules and email format", () => {
    expect(teamUserIssues(form({ username: "ab" })).username).toBe("invalid");
    expect(teamUserIssues(form({ username: "bad name" })).username).toBe("invalid");
    expect(teamUserIssues(form({ email: "not-an-email" })).email).toBe("invalid");
    expect(teamUserIssuesValid(teamUserIssues(form()))).toBe(true);
  });

  it("requires at least eight password characters", () => {
    expect(teamUserIssues(form({ password: "short" })).password).toBe("tooShort");
  });

  it("limits the display name to 120 characters", () => {
    expect(teamUserIssues(form({ displayName: "a".repeat(121) })).displayName).toBe("tooLong");
    expect(teamUserIssues(form({ displayName: "a".repeat(120) })).displayName).toBeNull();
  });
});

describe("teamUserCreateInput", () => {
  it("trims fields and omits a blank display name", () => {
    expect(teamUserCreateInput(form({ displayName: "  ", customerAdmin: true }))).toEqual({
      username: "teammate",
      email: "teammate@example.test",
      password: "password123",
      displayName: undefined,
      customerAdmin: true,
    });
  });
});
