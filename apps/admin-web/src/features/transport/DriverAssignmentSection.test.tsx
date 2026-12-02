import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { Waybill } from "@logistics/contracts";
import type { DriverUser } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["transport:write"] as string[],
  driverUserId: "u1" as string | null,
  users: [{ id: "u1", username: "driver-one", email: "d1@example.com" }] as DriverUser[],
  mutate: vi.fn(),
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({
    api: {
      waybills: { getDriver: vi.fn(), assignDriver: vi.fn() },
      driverUsers: vi.fn(),
    },
    principal: { permissions: state.permissions },
  }),
  hasPermission: (_principal: unknown, permission: string) =>
    state.permissions.includes(permission),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    if (options.queryKey[1] === "driver") {
      return {
        data: { driverUserId: state.driverUserId },
        isLoading: false,
        isError: false,
        error: null,
      };
    }
    return {
      data: { items: state.users },
      isLoading: false,
      isError: false,
      error: null,
    };
  },
  useMutation: () => ({
    mutate: state.mutate,
    isPending: false,
    isError: false,
    error: null,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

import DriverAssignmentSection from "./DriverAssignmentSection.tsx";

const waybill = {
  id: "11111111-1111-4111-8111-111111111111",
  waybillNo: "WB-2026-000001",
} as Waybill;

function render(): string {
  return renderToStaticMarkup(
    createElement(ThemeProvider, { theme }, createElement(DriverAssignmentSection, { waybill })),
  );
}

describe("DriverAssignmentSection", () => {
  beforeEach(() => {
    state.permissions = ["transport:write"];
    state.driverUserId = "u1";
    state.users = [{ id: "u1", username: "driver-one", email: "d1@example.com" }];
    state.mutate.mockClear();
  });

  it("renders the current driver username and email", () => {
    const html = render();
    expect(html).toContain("transport.driverTitle");
    expect(html).toContain("driver-one");
    expect(html).toContain("d1@example.com");
  });

  it("shows unassigned when no driver is set", () => {
    state.driverUserId = null;
    expect(render()).toContain("transport.driverUnassigned");
  });

  it("hints that a driver account must exist when the list is empty", () => {
    state.users = [];
    expect(render()).toContain("transport.driverNoUsers");
  });

  it("is hidden without transport:write", () => {
    state.permissions = [];
    expect(render()).toBe("");
  });
});
