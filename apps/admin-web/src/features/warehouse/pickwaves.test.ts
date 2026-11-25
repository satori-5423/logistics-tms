import { describe, expect, it } from "vitest";
import type { Shipment } from "@logistics/contracts";
import {
  allowedPickWaveActions,
  availableShipments,
  isPickWaveDraftValid,
  pickWaveStatusColor,
  shipmentLabel,
} from "./pickwaves.ts";

function shipment(overrides: Partial<Shipment>): Shipment {
  return {
    id: "s1",
    orderId: "o1",
    warehouseId: "w1",
    status: "CREATED",
    waybillNo: null,
    createdAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("pick wave actions", () => {
  it("allows start/cancel on OPEN and complete/cancel on PICKING", () => {
    expect(allowedPickWaveActions("OPEN")).toEqual(["start", "cancel"]);
    expect(allowedPickWaveActions("PICKING")).toEqual(["complete", "cancel"]);
  });

  it("offers no actions for finished waves", () => {
    expect(allowedPickWaveActions("COMPLETED")).toEqual([]);
    expect(allowedPickWaveActions("CANCELLED")).toEqual([]);
  });

  it("maps statuses to chip colors", () => {
    expect(pickWaveStatusColor("OPEN")).toBe("info");
    expect(pickWaveStatusColor("PICKING")).toBe("warning");
    expect(pickWaveStatusColor("COMPLETED")).toBe("success");
    expect(pickWaveStatusColor("CANCELLED")).toBe("default");
  });
});

describe("pick wave draft", () => {
  it("only lists CREATED shipments of the chosen warehouse", () => {
    const shipments = [
      shipment({ id: "s1" }),
      shipment({ id: "s2", status: "DISPATCHED" }),
      shipment({ id: "s3", warehouseId: "w2" }),
    ];
    expect(availableShipments(shipments, "w1").map((row) => row.id)).toEqual(["s1"]);
    expect(availableShipments(shipments, "")).toEqual([]);
  });

  it("requires a warehouse and at least one shipment", () => {
    expect(isPickWaveDraftValid({ warehouseId: "w1", shipmentIds: ["s1"] })).toBe(true);
    expect(isPickWaveDraftValid({ warehouseId: "", shipmentIds: ["s1"] })).toBe(false);
    expect(isPickWaveDraftValid({ warehouseId: "w1", shipmentIds: [] })).toBe(false);
  });

  it("labels shipments by waybill or order", () => {
    expect(shipmentLabel({ waybillNo: "WB-1", orderId: "o1" })).toBe("WB-1");
    expect(shipmentLabel({ waybillNo: null, orderId: "o1" })).toBe("o1");
  });
});
