import { z } from "zod";
import {
  CustomerIdSchema,
  DateOnlySchema,
  IdSchema,
  MoneySchema,
  OrderIdSchema,
  ShipmentIdSchema,
  TimestampSchema,
  WaybillIdSchema,
  WarehouseIdSchema,
} from "./common.ts";

/* ---------------------------------------------------------------- master data */

export const CustomerSchema = z.object({
  id: CustomerIdSchema,
  code: z.string(),
  name: z.string(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  email: z.string().nullable(),
  city: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type Customer = z.infer<typeof CustomerSchema>;

export const WarehouseSchema = z.object({
  id: WarehouseIdSchema,
  code: z.string(),
  name: z.string(),
  city: z.string(),
  address: z.string().nullable(),
  active: z.boolean(),
  createdAt: TimestampSchema,
});
export type Warehouse = z.infer<typeof WarehouseSchema>;

export const CarrierSchema = z.object({
  id: IdSchema,
  code: z.string(),
  name: z.string(),
  serviceLevel: z.string(),
  active: z.boolean(),
});
export type Carrier = z.infer<typeof CarrierSchema>;

export const ItemSchema = z.object({
  id: IdSchema,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  weightKg: z.number().nonnegative(),
  volumeM3: z.number().nonnegative(),
  batchTracked: z.boolean(),
  expiryTracked: z.boolean(),
});
export type Item = z.infer<typeof ItemSchema>;

export const CarrierRateQuerySchema = z.object({
  originCity: z.string().min(1),
  destinationCity: z.string().min(1),
  serviceLevel: z.string().optional(),
  weightKg: z.number().nonnegative().optional(),
  volumeM3: z.number().nonnegative().optional(),
});
export type CarrierRateQuery = z.infer<typeof CarrierRateQuerySchema>;

export const CarrierRateQuoteSchema = z.object({
  carrierId: IdSchema,
  carrierName: z.string(),
  serviceLevel: z.string(),
  transitDays: z.number().int().positive(),
  amount: MoneySchema,
  validFrom: DateOnlySchema.nullable(),
  validTo: DateOnlySchema.nullable(),
});
export type CarrierRateQuote = z.infer<typeof CarrierRateQuoteSchema>;

/* --------------------------------------------------------------------- orders */

export const OrderStatusSchema = z.enum([
  "CREATED",
  "ALLOCATED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const OrderLineInputSchema = z.object({
  itemId: IdSchema,
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});
export type OrderLineInput = z.infer<typeof OrderLineInputSchema>;

export const CreateOrderInputSchema = z.object({
  customerId: CustomerIdSchema,
  warehouseId: WarehouseIdSchema,
  requestedDate: DateOnlySchema.optional(),
  remark: z.string().max(2000).optional(),
  lines: z.array(OrderLineInputSchema).min(1).max(500),
});
export type CreateOrderInput = z.infer<typeof CreateOrderInputSchema>;

export const OrderLineSchema = z.object({
  id: IdSchema,
  itemId: IdSchema,
  itemName: z.string(),
  quantity: z.number().int(),
  batch: z.string().nullable(),
  expiryDate: z.string().nullable(),
});
export type OrderLine = z.infer<typeof OrderLineSchema>;

export const OrderSchema = z.object({
  id: OrderIdSchema,
  reference: z.string(),
  customerId: CustomerIdSchema,
  customerName: z.string(),
  warehouseId: WarehouseIdSchema,
  warehouseName: z.string(),
  status: OrderStatusSchema,
  requestedDate: z.string().nullable(),
  remark: z.string().nullable(),
  lineCount: z.number().int(),
  waybillNo: z.string().nullable(),
  lines: z.array(OrderLineSchema),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Order = z.infer<typeof OrderSchema>;

/* ------------------------------------------------------------------ inventory */

export const StockSchema = z.object({
  id: IdSchema,
  warehouseId: WarehouseIdSchema,
  itemId: IdSchema,
  itemName: z.string(),
  batch: z.string().nullable(),
  expiryDate: z.string().nullable(),
  qtyOnHand: z.number().int(),
  qtyAllocated: z.number().int(),
  qtyAvailable: z.number().int(),
});
export type Stock = z.infer<typeof StockSchema>;

export const ReceiveStockInputSchema = z.object({
  warehouseId: WarehouseIdSchema,
  itemId: IdSchema,
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});
export type ReceiveStockInput = z.infer<typeof ReceiveStockInputSchema>;

/* ------------------------------------------------------- outbound / transport */

export const ShipmentStatusSchema = z.enum([
  "CREATED",
  "PICKED",
  "DISPATCHED",
  "DELIVERED",
  "CANCELLED",
]);
export type ShipmentStatus = z.infer<typeof ShipmentStatusSchema>;

export const ShipmentSchema = z.object({
  id: ShipmentIdSchema,
  orderId: OrderIdSchema,
  warehouseId: WarehouseIdSchema,
  status: ShipmentStatusSchema,
  waybillNo: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type Shipment = z.infer<typeof ShipmentSchema>;

export const ShipmentLineSchema = z.object({
  id: IdSchema,
  shipmentId: ShipmentIdSchema,
  orderLineId: IdSchema.nullable(),
  itemId: IdSchema,
  itemName: z.string(),
  quantity: z.number().int().positive(),
  pickedQuantity: z.number().int().nonnegative(),
  packedQuantity: z.number().int().nonnegative(),
});
export type ShipmentLine = z.infer<typeof ShipmentLineSchema>;

export const ShipmentDetailSchema = ShipmentSchema.extend({
  lines: z.array(ShipmentLineSchema),
});
export type ShipmentDetail = z.infer<typeof ShipmentDetailSchema>;

export const ShipmentLineInputSchema = z.object({
  orderLineId: IdSchema.optional(),
  itemId: IdSchema,
  itemName: z.string().min(1).max(200),
  quantity: z.number().int().positive(),
});
export type ShipmentLineInput = z.infer<typeof ShipmentLineInputSchema>;

export const SetShipmentLinesInputSchema = z.object({
  lines: z.array(ShipmentLineInputSchema).min(1),
});
export type SetShipmentLinesInput = z.infer<typeof SetShipmentLinesInputSchema>;

export const ShipmentLineQuantityInputSchema = z.object({
  lineId: IdSchema,
  quantity: z.number().int().nonnegative(),
});
export type ShipmentLineQuantityInput = z.infer<typeof ShipmentLineQuantityInputSchema>;

export const ConfirmShipmentLinesInputSchema = z.object({
  lines: z.array(ShipmentLineQuantityInputSchema).min(1),
});
export type ConfirmShipmentLinesInput = z.infer<typeof ConfirmShipmentLinesInputSchema>;

export const WaybillStatusSchema = z.enum([
  "CREATED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "EXCEPTION",
]);
export type WaybillStatus = z.infer<typeof WaybillStatusSchema>;

export const WaybillSchema = z.object({
  id: WaybillIdSchema,
  tenantId: IdSchema,
  waybillNo: z.string(),
  orderId: OrderIdSchema,
  customerId: CustomerIdSchema,
  carrierId: IdSchema,
  carrierName: z.string(),
  status: WaybillStatusSchema,
  originCity: z.string(),
  destinationCity: z.string(),
  estimatedDelivery: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type Waybill = z.infer<typeof WaybillSchema>;

export const CreateWaybillInputSchema = z.object({
  orderId: OrderIdSchema,
  customerId: CustomerIdSchema,
  originCity: z.string(),
  destinationCity: z.string(),
  carrierId: IdSchema.optional(),
  carrierName: z.string().optional(),
});
export type CreateWaybillInput = z.infer<typeof CreateWaybillInputSchema>;

/* ------------------------------------------------------------------- tracking */

export const TrackingEventStatusSchema = z.enum([
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "EXCEPTION",
]);
export type TrackingEventStatus = z.infer<typeof TrackingEventStatusSchema>;

export const CreateTrackingEventInputSchema = z.object({
  waybillNo: z.string().min(1),
  status: TrackingEventStatusSchema,
  location: z.string().max(200).optional(),
  note: z.string().max(1000).optional(),
  occurredAt: TimestampSchema.optional(),
});
export type CreateTrackingEventInput = z.infer<typeof CreateTrackingEventInputSchema>;

export const TrackingEventSchema = z.object({
  id: IdSchema,
  waybillNo: z.string(),
  status: z.string(),
  location: z.string().nullable(),
  note: z.string().nullable(),
  occurredAt: TimestampSchema,
});
export type TrackingEvent = z.infer<typeof TrackingEventSchema>;

export const PublicTrackingSchema = z.object({
  waybillNo: z.string(),
  status: WaybillStatusSchema,
  originCity: z.string(),
  destinationCity: z.string(),
  estimatedDelivery: z.string().nullable(),
  events: z.array(TrackingEventSchema),
});
export type PublicTracking = z.infer<typeof PublicTrackingSchema>;

/* -------------------------------------------------------------------- billing */

export const ChargeSchema = z.object({
  id: IdSchema,
  customerId: CustomerIdSchema.nullable(),
  orderId: OrderIdSchema,
  waybillNo: z.string().nullable(),
  description: z.string(),
  amount: MoneySchema,
  createdAt: TimestampSchema,
});
export type Charge = z.infer<typeof ChargeSchema>;
