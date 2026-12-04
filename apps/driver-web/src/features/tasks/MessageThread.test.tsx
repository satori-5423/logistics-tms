import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { DispatchMessage } from "@logistics/api-client";
import MessageThread from "./MessageThread.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tasks: {
          messagesEmpty: "No messages yet",
          messageDriver: "You",
          messageDispatch: "Dispatch",
        },
      },
    },
  },
  initAsync: false,
});

const messages: DispatchMessage[] = [
  {
    id: "m1",
    waybillNo: "WB-2026-000001",
    body: "Please call on arrival.",
    fromDriver: false,
    senderUserId: "u1",
    senderUsername: "dispatch",
    createdAt: "2026-12-15T08:00:00.000Z",
  },
  {
    id: "m2",
    waybillNo: "WB-2026-000001",
    body: "On my way.",
    fromDriver: true,
    senderUserId: "u2",
    senderUsername: "driver",
    createdAt: "2026-12-15T08:05:00.000Z",
  },
];

describe("MessageThread", () => {
  it("shows an empty state when there are no messages", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <MessageThread items={[]} />
      </I18nextProvider>,
    );
    expect(html).toContain("No messages yet");
  });

  it("distinguishes dispatch and driver bubbles with labels and bodies", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <MessageThread items={messages} />
      </I18nextProvider>,
    );
    expect(html).toContain('data-from="dispatch"');
    expect(html).toContain('data-from="driver"');
    expect(html).toContain("Please call on arrival.");
    expect(html).toContain("On my way.");
    expect(html).toContain("Dispatch");
    expect(html).toContain("You");
  });
});
