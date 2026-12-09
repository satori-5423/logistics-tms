import type { Waybill, WaybillStatus } from "@logistics/contracts";

export const WAYBILL_BOARD_COLUMNS = [
  { key: "todo", statuses: ["CREATED"] },
  { key: "assigned", statuses: ["PICKED_UP"] },
  { key: "inTransit", statuses: ["IN_TRANSIT", "OUT_FOR_DELIVERY"] },
  { key: "delivered", statuses: ["DELIVERED"] },
  { key: "exception", statuses: ["EXCEPTION"] },
] as const satisfies ReadonlyArray<{
  key: string;
  statuses: readonly WaybillStatus[];
}>;

export type WaybillBoardColumnKey = (typeof WAYBILL_BOARD_COLUMNS)[number]["key"];

export type WaybillBoardGroups = Record<WaybillBoardColumnKey, Waybill[]>;

/** Groups waybills into the board columns, preserving API order within each column. */
export function groupWaybillsForBoard(waybills: readonly Waybill[]): WaybillBoardGroups {
  const groups: WaybillBoardGroups = {
    todo: [],
    assigned: [],
    inTransit: [],
    delivered: [],
    exception: [],
  };
  for (const waybill of waybills) {
    const column = WAYBILL_BOARD_COLUMNS.find((entry) =>
      (entry.statuses as readonly WaybillStatus[]).includes(waybill.status),
    );
    if (column) groups[column.key].push(waybill);
  }
  return groups;
}
