import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { Pod } from "@logistics/contracts";
import PodListCard from "./PodListCard.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tracking: {
          pods: "Proof of delivery",
          podsHint: "Signed delivery evidence uploaded for this shipment",
          noPods: "No proof of delivery uploaded yet",
          podKind: { PHOTO: "Photo", SIGNATURE: "Signature", DOCUMENT: "Document" },
          podReceivedBy: "Received by",
          podCapturedAt: "Captured",
          downloadPod: "Download",
        },
      },
    },
  },
  initAsync: false,
});

const pod: Pod = {
  id: "11111111-2222-3333-4444-555555555555",
  waybillNo: "WB-2026-000001",
  fileId: "22222222-3333-4444-5555-666666666666",
  kind: "PHOTO",
  note: "Left at reception",
  receivedBy: "Li",
  capturedAt: null,
  uploadedBy: null,
  createdAt: "2026-12-12T00:00:00.000Z",
};

function render(items: Pod[]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <PodListCard
        items={items}
        loading={false}
        error={null}
        downloadError={null}
        downloading={false}
        onDownload={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("PodListCard", () => {
  it("shows only the empty message when no POD was uploaded", () => {
    const html = render([]);
    expect(html).toContain("No proof of delivery uploaded yet");
    expect(html).not.toContain("Signed delivery evidence uploaded for this shipment");
  });

  it("shows the uploaded summary and details when PODs exist", () => {
    const html = render([pod]);
    expect(html).toContain("Signed delivery evidence uploaded for this shipment");
    expect(html).not.toContain("No proof of delivery uploaded yet");
    expect(html).toContain("Photo");
    expect(html).toContain("Left at reception");
    expect(html).toContain("Received by");
  });
});
