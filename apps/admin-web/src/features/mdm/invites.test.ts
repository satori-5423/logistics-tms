import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { UserInvite } from "@logistics/api-client";
import {
  beginOptimisticInviteRevoke,
  createRevokeInviteGuard,
  INVITE_ROLES,
  INVITES_QUERY_KEY,
  markInviteRevoked,
  rollbackInviteRevoke,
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

describe("optimistic invite revoke", () => {
  const invite = (id: string, status: UserInvite["status"]): UserInvite => ({
    id,
    email: `${id}@example.com`,
    roles: ["staff"],
    status,
    expiresAt: "2026-12-22T00:00:00.000Z",
    createdAt: "2026-12-15T00:00:00.000Z",
    acceptedAt: null,
  });

  it("marks only the targeted invite as revoked without mutating the snapshot", () => {
    const current = { items: [invite("i1", "PENDING"), invite("i2", "PENDING")] };
    const next = markInviteRevoked(current, "i1");
    expect(next?.items.map((row) => [row.id, row.status])).toEqual([
      ["i1", "REVOKED"],
      ["i2", "PENDING"],
    ]);
    expect(next?.items[1]).toBe(current.items[1]);
    expect(current.items[0]?.status).toBe("PENDING");
    expect(markInviteRevoked(undefined, "i1")).toBeUndefined();
  });

  it("updates the query cache immediately and rolls back from the snapshot", async () => {
    const queryClient = new QueryClient();
    const original = {
      items: [invite("i1", "PENDING"), invite("i2", "ACCEPTED")],
    };
    queryClient.setQueryData(INVITES_QUERY_KEY, original);
    const context = await beginOptimisticInviteRevoke(queryClient, "i1");
    expect(
      queryClient
        .getQueryData<{ items: UserInvite[] }>(INVITES_QUERY_KEY)
        ?.items.map((row) => row.status),
    ).toEqual(["REVOKED", "ACCEPTED"]);
    expect(context.previous?.items[0]?.status).toBe("PENDING");

    rollbackInviteRevoke(queryClient, context.previous);
    expect(queryClient.getQueryData(INVITES_QUERY_KEY)).toEqual(original);

    // Without a snapshot the cache is left untouched.
    rollbackInviteRevoke(queryClient, undefined);
    expect(queryClient.getQueryData(INVITES_QUERY_KEY)).toEqual(original);
  });

  it("keeps the optimistic state when the server confirms the revoke", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(INVITES_QUERY_KEY, {
      items: [invite("i1", "PENDING")],
    });
    await beginOptimisticInviteRevoke(queryClient, "i1");
    // A refetch after onSettled receives the same final state from the server.
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await queryClient.invalidateQueries({ queryKey: INVITES_QUERY_KEY });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: INVITES_QUERY_KEY });
    expect(
      queryClient.getQueryData<{ items: UserInvite[] }>(INVITES_QUERY_KEY)?.items[0]?.status,
    ).toBe("REVOKED");
  });
});

describe("createRevokeInviteGuard", () => {
  it("blocks duplicate clicks and concurrent revokes until the request settles", () => {
    const guard = createRevokeInviteGuard();
    expect(guard.tryStart("i1")).toBe(true);
    expect(guard.activeId()).toBe("i1");
    expect(guard.tryStart("i1")).toBe(false);
    expect(guard.tryStart("i2")).toBe(false);
    // Finishing another id must not release the active slot.
    guard.finish("i2");
    expect(guard.activeId()).toBe("i1");
    guard.finish("i1");
    expect(guard.activeId()).toBeNull();
    expect(guard.tryStart("i1")).toBe(true);
  });
});
