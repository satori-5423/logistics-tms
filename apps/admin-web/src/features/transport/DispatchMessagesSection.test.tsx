import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { DispatchMessage } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["transport:write"] as string[],
  messages: [
    {
      id: "m1",
      waybillNo: "WB-1",
      body: "Please call the consignee.",
      fromDriver: false,
      senderUserId: "dispatcher",
      senderUsername: "dispatcher",
      createdAt: "2026-12-15T09:00:00.000Z",
    },
    {
      id: "m2",
      waybillNo: "WB-1",
      body: "Arrived at the gate.",
      fromDriver: true,
      senderUserId: "driver-one",
      senderUsername: "driver-one",
      createdAt: "2026-12-15T10:00:00.000Z",
    },
  ] as DispatchMessage[],
  error: null as unknown,
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({
    api: {
      waybills: { listMessages: vi.fn(), sendMessage: vi.fn() },
    },
    principal: { permissions: state.permissions },
  }),
  hasPermission: (_principal: unknown, permission: string) =>
    state.permissions.includes(permission),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: state.error ? undefined : { items: state.messages },
    isLoading: false,
    isError: Boolean(state.error),
    error: state.error,
  }),
  useMutation: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

import DispatchMessagesSection from "./DispatchMessagesSection.tsx";

function render(): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(DispatchMessagesSection, { waybillNo: "WB-1" }),
    ),
  );
}

describe("DispatchMessagesSection", () => {
  beforeEach(() => {
    state.permissions = ["transport:write"];
    state.messages = [
      {
        id: "m1",
        waybillNo: "WB-1",
        body: "Please call the consignee.",
        fromDriver: false,
        senderUserId: "dispatcher",
        senderUsername: "dispatcher",
        createdAt: "2026-12-15T09:00:00.000Z",
      },
      {
        id: "m2",
        waybillNo: "WB-1",
        body: "Arrived at the gate.",
        fromDriver: true,
        senderUserId: "driver-one",
        senderUsername: "driver-one",
        createdAt: "2026-12-15T10:00:00.000Z",
      },
    ];
    state.error = null;
  });

  it("renders dispatch and driver messages with sender labels", () => {
    const html = render();
    expect(html).toContain("transport.dispatchMessages");
    expect(html).toContain("transport.dispatchMessageFromOffice");
    expect(html).toContain("transport.dispatchMessageFromDriver");
    expect(html).toContain("Please call the consignee.");
    expect(html).toContain("Arrived at the gate.");
    expect(html).toContain("driver-one");
    expect(html).toContain("dispatcher");
  });

  it("shows the send form only with transport:write", () => {
    expect(render()).toContain("transport.dispatchMessageSend");

    state.permissions = ["transport:read"];
    const readOnly = render();
    expect(readOnly).toContain("Please call the consignee.");
    expect(readOnly).not.toContain("transport.dispatchMessageSend");
  });

  it("shows an empty state when there are no messages", () => {
    state.messages = [];
    expect(render()).toContain("transport.dispatchMessageEmpty");
  });

  it("shows an inline list error", () => {
    state.error = new Error("boom");
    expect(render()).toContain("boom");
  });
});
