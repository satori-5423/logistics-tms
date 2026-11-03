import { describe, expect, it } from "vitest";
import type { Waybill, WaybillStatus } from "@logistics/contracts";
import {
  groupWaybillsForBoard,
  WAYBILL_BOARD_COLUMNS,
} from "./board.ts";

function waybill(id: string, status: WaybillStatus): Waybill {
  return { id, waybillNo: `WB-${id}`, status } as Waybill;
}

describe("WAYBILL_BOARD_COLUMNS", () => {
  it("covers every waybill status exactly once", () => {
    const statuses = WAYBILL_BOARD_COLUMNS.flatMap((column) => [...column.statuses]);
    expect(statuses).toEqual([
      "CREATED",
      "PICKED_UP",
      "IN_TRANSIT",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "EXCEPTION",
    ]);
    expect(new Set(statuses).size).toBe(statuses.length);
  });
});

describe("groupWaybillsForBoard", () => {
  it("groups statuses into their columns", () => {
    const groups = groupWaybillsForBoard([
      waybill("a", "CREATED"),
      waybill("b", "PICKED_UP"),
      waybill("c", "IN_TRANSIT"),
      waybill("d", "OUT_FOR_DELIVERY"),
      waybill("e", "DELIVERED"),
      waybill("f", "EXCEPTION"),
    ]);
    expect(groups.todo.map((item) => item.id)).toEqual(["a"]);
    expect(groups.assigned.map((item) => item.id)).toEqual(["b"]);
    expect(groups.inTransit.map((item) => item.id)).toEqual(["c", "d"]);
    expect(groups.delivered.map((item) => item.id)).toEqual(["e"]);
    expect(groups.exception.map((item) => item.id)).toEqual(["f"]);
  });

  it("keeps empty columns empty", () => {
    const groups = groupWaybillsForBoard([waybill("a", "CREATED")]);
    expect(groups.assigned).toEqual([]);
    expect(groups.exception).toEqual([]);
  });
});
