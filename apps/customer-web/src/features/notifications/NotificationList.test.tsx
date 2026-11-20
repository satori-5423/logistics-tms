import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { InboxNotification } from "./inbox.ts";
import NotificationList from "./NotificationList.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        notifications: {
          empty: "No notifications yet",
          markRead: "Mark as read",
          new: "New",
          types: {
            "shipment.delivered": "Shipment delivered",
            "order.shipped": "Order shipped",
          },
        },
      },
    },
  },
  initAsync: false,
});

const unread: InboxNotification = {
  id: "11111111-2222-3333-4444-555555555555",
  type: "order.shipped",
  title: "Order ORD-2026-000001 shipped",
  body: "Your order is on the way.",
  readAt: null,
  createdAt: "2026-12-12T08:00:00.000Z",
};

const read: InboxNotification = {
  id: "22222222-3333-4444-5555-666666666666",
  type: "shipment.delivered",
  title: "Shipment delivered",
  body: "Proof of delivery is available.",
  readAt: "2026-12-12T09:00:00.000Z",
  createdAt: "2026-12-12T07:00:00.000Z",
};

function render(items: InboxNotification[]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <NotificationList items={items} busyId={null} onMarkRead={() => undefined} />
    </I18nextProvider>,
  );
}

describe("NotificationList", () => {
  it("shows an empty state when there are no notifications", () => {
    expect(render([])).toContain("No notifications yet");
  });

  it("shows type, title, body and marks unread entries", () => {
    const html = render([unread, read]);
    expect(html).toContain("Order shipped");
    expect(html).toContain("Your order is on the way.");
    expect(html).toContain("New");
    expect(html).toContain("Shipment delivered");
  });

  it("offers mark-as-read only for unread notifications", () => {
    expect(render([unread])).toContain("Mark as read");
    expect(render([read])).not.toContain("Mark as read");
  });
});
