export const NOTIFICATION_TYPES = [
  "shipment.delivered",
  "order.shipped",
  "order.cancelled",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
