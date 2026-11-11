/**
 * Wide screens keep the contacts action at the end of the grid. Narrow screens
 * put it first so the entry is visible before any horizontal scrolling.
 */
export function orderCustomerColumns<T>(columns: readonly T[], actions: T, compact: boolean): T[] {
  return compact ? [actions, ...columns] : [...columns, actions];
}
