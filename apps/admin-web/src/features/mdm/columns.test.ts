import { describe, expect, it } from "vitest";
import { orderCustomerColumns } from "./columns.ts";

const base = ["code", "name", "city"];
const actions = "actions";

describe("orderCustomerColumns", () => {
  it("keeps the actions column last on wide screens", () => {
    expect(orderCustomerColumns(base, actions, false)).toEqual(["code", "name", "city", "actions"]);
  });

  it("moves the actions column first on narrow screens", () => {
    expect(orderCustomerColumns(base, actions, true)).toEqual(["actions", "code", "name", "city"]);
  });

  it("does not mutate the input columns", () => {
    orderCustomerColumns(base, actions, true);
    expect(base).toEqual(["code", "name", "city"]);
  });
});
