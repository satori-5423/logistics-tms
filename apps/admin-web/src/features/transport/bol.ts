/**
 * MUI's app bar sits at drawer + 1 and the navigation drawer at drawer + 2.
 * A waybill detail drawer must render above both so its header stays clickable.
 */
export function waybillDrawerZIndex(drawerZIndex: number): number {
  return drawerZIndex + 3;
}
