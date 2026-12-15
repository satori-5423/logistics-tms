import { z } from "zod";
import { IdSchema } from "./common.ts";

export const EVENT_NAMES = [
  "order.created",
  "order.allocated",
  "order.shipped",
  "order.cancelled",
  "waybill.created",
  "tracking.updated",
  "shipment.delivered",
  "charge.created",
  "stock.received",
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export const EventPayloads = {
  "order.created": z.object({
    orderId: IdSchema,
    reference: z.string(),
    customerId: IdSchema,
    warehouseId: IdSchema,
    lineCount: z.number().int().nonnegative(),
  }),
  "order.allocated": z.object({
    orderId: IdSchema,
    reference: z.string(),
  }),
  "order.shipped": z.object({
    orderId: IdSchema,
    reference: z.string(),
    shipmentId: IdSchema,
    waybillNo: z.string(),
  }),
  "order.cancelled": z.object({
    orderId: IdSchema,
    reference: z.string(),
    reason: z.string().optional(),
  }),
  "waybill.created": z.object({
    waybillId: IdSchema,
    waybillNo: z.string(),
    orderId: IdSchema,
  }),
  "tracking.updated": z.object({
    waybillNo: z.string(),
    status: z.string(),
    occurredAt: z.string(),
  }),
  "shipment.delivered": z.object({
    waybillNo: z.string(),
    orderId: IdSchema,
    customerId: IdSchema,
  }),
  "charge.created": z.object({
    chargeId: IdSchema,
    orderId: IdSchema,
    amount: z.number().int(),
    currency: z.string().length(3),
  }),
  "stock.received": z.object({
    warehouseId: IdSchema,
    itemId: IdSchema,
    quantity: z.number().int().positive(),
    batch: z.string().max(64).optional(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
} satisfies Record<EventName, z.ZodTypeAny>;

export type EventPayload<N extends EventName> = z.infer<(typeof EventPayloads)[N]>;

export interface DomainEvent<N extends EventName = EventName> {
  id: string;
  name: N;
  version: number;
  tenantId: string;
  occurredAt: string;
  correlationId?: string;
  payload: EventPayload<N>;
}

export type AnyDomainEvent = { [N in EventName]: DomainEvent<N> }[EventName];

export interface DomainEventInput<N extends EventName = EventName> {
  name: N;
  version?: number;
  tenantId: string;
  correlationId?: string;
  payload: EventPayload<N>;
}

export const CURRENT_EVENT_VERSION = 1;
