import type { PickWaveStatus } from "@logistics/api-client";
import type { Shipment } from "@logistics/contracts";

/** Statuses in the order the console lists them. */
export const PICK_WAVE_STATUSES: readonly PickWaveStatus[] = [
  "OPEN",
  "PICKING",
  "COMPLETED",
  "CANCELLED",
];

export type PickWaveAction = "start" | "complete" | "cancel";

/** Mirrors the backend state machine: OPEN can start, PICKING can complete, both can cancel. */
export function allowedPickWaveActions(status: PickWaveStatus): PickWaveAction[] {
  if (status === "OPEN") return ["start", "cancel"];
  if (status === "PICKING") return ["complete", "cancel"];
  return [];
}

export type WaveChipColor = "info" | "warning" | "success" | "default";

export function pickWaveStatusColor(status: PickWaveStatus): WaveChipColor {
  if (status === "OPEN") return "info";
  if (status === "PICKING") return "warning";
  if (status === "COMPLETED") return "success";
  return "default";
}

/** Only CREATED shipments of the chosen warehouse can join a new wave. */
export function availableShipments(
  shipments: readonly Shipment[],
  warehouseId: string,
): Shipment[] {
  if (!warehouseId) return [];
  return shipments.filter(
    (shipment) => shipment.warehouseId === warehouseId && shipment.status === "CREATED",
  );
}

export function isPickWaveDraftValid(draft: {
  warehouseId: string;
  shipmentIds: readonly string[];
}): boolean {
  return draft.warehouseId !== "" && draft.shipmentIds.length > 0;
}

/** Shipments have no reference of their own, so fall back to the order id. */
export function shipmentLabel(shipment: Pick<Shipment, "waybillNo" | "orderId">): string {
  return shipment.waybillNo ?? shipment.orderId;
}
