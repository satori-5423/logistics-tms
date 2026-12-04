import { describe, expect, it, vi } from "vitest";
import {
  INVITE_ROLES,
  buildInviteInput,
  canRevokeInvite,
  copyText,
  inviteDraftErrors,
  inviteStatusColor,
  isInviteRole,
  isValidInviteEmail,
  resolveInviteUrl,
} from "./invites.ts";

describe("invite roles", () => {
  it("lists the backend roles", () => {
    expect(INVITE_ROLES).toEqual(["staff", "warehouse", "finance", "admin", "driver"]);
    expect(isInviteRole("driver")).toBe(true);
    expect(isInviteRole("customer")).toBe(false);
  });
});

describe("invite draft", () => {
  it("validates email addresses", () => {
    expect(isValidInviteEmail(" New.User@Example.com ")).toBe(true);
    expect(isValidInviteEmail("no-at-sign")).toBe(false);
    expect(isValidInviteEmail("a@b")).toBe(false);
    expect(isValidInviteEmail("")).toBe(false);
    expect(isValidInviteEmail(`${"a".repeat(190)}@example.com`)).toBe(false);
  });

  it("flags a missing email or role", () => {
    expect(inviteDraftErrors({ email: "bad", roles: [] })).toEqual({ email: true, roles: true });
    expect(inviteDraftErrors({ email: "a@b.co", roles: ["staff"] })).toEqual({
      email: false,
      roles: false,
    });
    expect(inviteDraftErrors({ email: "a@b.co", roles: ["customer"] })).toEqual({
      email: false,
      roles: true,
    });
  });

  it("builds the create payload with a lowercase email and unique roles", () => {
    const result = buildInviteInput({
      email: "  New.User@Example.com ",
      roles: ["staff", "driver", "staff", "customer"],
    });
    expect(result.valid).toBe(true);
    expect(result.input).toEqual({
      email: "new.user@example.com",
      roles: ["staff", "driver"],
    });
  });

  it("returns no payload for invalid drafts", () => {
    expect(buildInviteInput({ email: "", roles: ["staff"] }).input).toBeNull();
    expect(buildInviteInput({ email: "a@b.co", roles: [] }).input).toBeNull();
  });
});

describe("invite list helpers", () => {
  it("only revokes pending invitations", () => {
    expect(canRevokeInvite({ status: "PENDING" })).toBe(true);
    for (const status of ["ACCEPTED", "REVOKED", "EXPIRED"] as const) {
      expect(canRevokeInvite({ status })).toBe(false);
    }
  });

  it("maps statuses to chip colors", () => {
    expect(inviteStatusColor("PENDING")).toBe("warning");
    expect(inviteStatusColor("ACCEPTED")).toBe("success");
    expect(inviteStatusColor("REVOKED")).toBe("default");
    expect(inviteStatusColor("EXPIRED")).toBe("default");
  });

  it("resolves relative invite links against the console origin", () => {
    expect(resolveInviteUrl("/accept-invite?token=abc", "https://admin.example.com")).toBe(
      "https://admin.example.com/accept-invite?token=abc",
    );
    expect(resolveInviteUrl("https://x.test/accept-invite?token=1", "https://admin.example.com")).toBe(
      "https://x.test/accept-invite?token=1",
    );
    expect(resolveInviteUrl("/accept-invite?token=abc")).toBe("/accept-invite?token=abc");
  });
});

describe("copyText", () => {
  it("writes to a provided clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    expect(await copyText("link", { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("link");
  });

  it("returns false when the clipboard is missing or rejects", async () => {
    expect(await copyText("link", null)).toBe(false);
    expect(await copyText("link", {})).toBe(false);
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    expect(await copyText("link", { writeText })).toBe(false);
  });
});
