export const NOTIFICATION_TYPES = ["shipment.delivered"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
