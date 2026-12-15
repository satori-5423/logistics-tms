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
  dangerousGoods: z.boolean().optional(),
  hazardClass: z.string().nullable().optional(),
  unNumber: z.string().nullable().optional(),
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
export const CarrierContractSchema = z.object({
  id: IdSchema,
  carrierId: IdSchema,
  carrierName: z.string(),
  contractNo: z.string(),
  validFrom: DateOnlySchema,
  validTo: DateOnlySchema,
  notes: z.string().nullable(),
  archivedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type CarrierContract = z.infer<typeof CarrierContractSchema>;

export type CarrierRateQuote = z.infer<typeof CarrierRateQuoteSchema>;

/* --------------------------------------------------------------------- orders */

export const OrderStatusSchema = z.enum([
  "DRAFT",
  "PENDING_APPROVAL",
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
  priority: z.number().int().min(0).max(100).optional(),
  requestedDate: z.string().nullable(),
  remark: z.string().nullable(),
  approvalNote: z.string().nullable().optional(),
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
  locationId: IdSchema.nullable().optional(),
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
  dangerousGoods: z.boolean().optional(),
});
export type Waybill = z.infer<typeof WaybillSchema>;

export const CreateWaybillInputSchema = z.object({
  orderId: OrderIdSchema,
  customerId: CustomerIdSchema,
  originCity: z.string(),
  destinationCity: z.string(),
  carrierId: IdSchema.optional(),
  carrierName: z.string().optional(),
  dangerousGoods: z.boolean().optional(),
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
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});
export type CreateTrackingEventInput = z.infer<typeof CreateTrackingEventInputSchema>;

export const TrackingEventSchema = z.object({
  id: IdSchema,
  waybillNo: z.string(),
  status: z.string(),
  location: z.string().nullable(),
  note: z.string().nullable(),
  occurredAt: TimestampSchema,
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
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

export const PodKindSchema = z.enum(["PHOTO", "SIGNATURE", "DOCUMENT"]);
export type PodKind = z.infer<typeof PodKindSchema>;

export const PodSchema = z.object({
  id: IdSchema,
  waybillNo: z.string(),
  fileId: IdSchema,
  kind: PodKindSchema,
  note: z.string().nullable(),
  receivedBy: z.string().nullable(),
  capturedAt: TimestampSchema.nullable(),
  uploadedBy: IdSchema.nullable(),
  createdAt: TimestampSchema,
});
export type Pod = z.infer<typeof PodSchema>;

/* -------------------------------------------------------------------- billing */

export const CarrierCostSchema = z.object({
  id: IdSchema,
  orderId: OrderIdSchema,
  waybillNo: z.string().nullable(),
  carrierId: IdSchema.nullable(),
  carrierName: z.string().nullable(),
  customerId: CustomerIdSchema,
  originCity: z.string().nullable(),
  destinationCity: z.string().nullable(),
  amount: MoneySchema,
  incurredOn: DateOnlySchema,
  description: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type CarrierCost = z.infer<typeof CarrierCostSchema>;

export const CreateCarrierCostInputSchema = z
  .object({
    orderId: OrderIdSchema.optional(),
    waybillNo: z.string().min(1).max(64).optional(),
    carrierId: IdSchema.nullable().optional(),
    carrierName: z.string().max(200).nullable().optional(),
    amount: MoneySchema,
    incurredOn: DateOnlySchema,
    description: z.string().max(2000).nullable().optional(),
  })
  .refine((value) => value.orderId !== undefined || value.waybillNo !== undefined, {
    message: "orderId or waybillNo is required",
    path: ["waybillNo"],
  });
export type CreateCarrierCostInput = z.infer<typeof CreateCarrierCostInputSchema>;

export const MarginQuerySchema = z.object({
  periodStart: DateOnlySchema,
  periodEnd: DateOnlySchema,
  customerId: CustomerIdSchema.optional(),
  originCity: z.string().max(120).optional(),
  destinationCity: z.string().max(120).optional(),
  currency: z.string().length(3).optional(),
});
export type MarginQuery = z.infer<typeof MarginQuerySchema>;

export const MarginRowSchema = z.object({
  customerId: CustomerIdSchema,
  originCity: z.string().nullable(),
  destinationCity: z.string().nullable(),
  currency: z.string().length(3),
  revenue: MoneySchema,
  cost: MoneySchema,
  margin: MoneySchema,
  marginRate: z.number().nullable(),
  chargeCount: z.number().int().nonnegative(),
});
export type MarginRow = z.infer<typeof MarginRowSchema>;

export const MarginReportSchema = z.object({
  periodStart: DateOnlySchema,
  periodEnd: DateOnlySchema,
  currency: z.string().length(3),
  rows: z.array(MarginRowSchema),
  totals: z.object({
    revenue: MoneySchema,
    cost: MoneySchema,
    margin: MoneySchema,
    marginRate: z.number().nullable(),
  }),
});
export type MarginReport = z.infer<typeof MarginReportSchema>;

export const RateBasisSchema = z.enum(["WEIGHT", "VOLUME", "PIECE", "FLAT"]);
export type RateBasis = z.infer<typeof RateBasisSchema>;

export const RateCardStatusSchema = z.enum([
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ACTIVE",
  "ARCHIVED",
]);
export type RateCardStatus = z.infer<typeof RateCardStatusSchema>;

export const RateCardSchema = z.object({
  id: IdSchema,
  name: z.string(),
  customerId: CustomerIdSchema.nullable(),
  active: z.boolean(),
  version: z.number().int().positive(),
  status: RateCardStatusSchema,
  effectiveFrom: DateOnlySchema.nullable(),
  effectiveTo: DateOnlySchema.nullable(),
  createdAt: TimestampSchema,
});
export type RateCard = z.infer<typeof RateCardSchema>;

export const RateRuleSchema = z.object({
  id: IdSchema,
  rateCardId: IdSchema,
  name: z.string(),
  priority: z.number().int(),
  originCity: z.string().nullable(),
  destinationCity: z.string().nullable(),
  basis: RateBasisSchema,
  unitPrice: MoneySchema,
  minimumCharge: MoneySchema,
  active: z.boolean(),
  createdAt: TimestampSchema,
});
export type RateRule = z.infer<typeof RateRuleSchema>;

export const CreateRateCardInputSchema = z.object({
  name: z.string().min(1).max(200),
  customerId: CustomerIdSchema.nullable().optional(),
  effectiveFrom: DateOnlySchema.nullable().optional(),
  effectiveTo: DateOnlySchema.nullable().optional(),
});
export type CreateRateCardInput = z.infer<typeof CreateRateCardInputSchema>;

export const UpdateRateCardInputSchema = CreateRateCardInputSchema.partial().extend({
  active: z.boolean().optional(),
});

export const CreateRateRuleInputSchema = z.object({
  rateCardId: IdSchema,
  name: z.string().min(1).max(200),
  priority: z.number().int().min(0).max(1000).optional(),
  originCity: z.string().max(120).nullable().optional(),
  destinationCity: z.string().max(120).nullable().optional(),
  basis: RateBasisSchema,
  unitPrice: MoneySchema,
  minimumCharge: MoneySchema,
});
export type CreateRateRuleInput = z.infer<typeof CreateRateRuleInputSchema>;

export const UpdateRateRuleInputSchema = CreateRateRuleInputSchema.partial().extend({
  active: z.boolean().optional(),
});

export const QuoteFreightInputSchema = z.object({
  customerId: CustomerIdSchema,
  originCity: z.string().max(120).optional(),
  destinationCity: z.string().max(120).optional(),
  weightKg: z.number().nonnegative().optional(),
  volumeM3: z.number().nonnegative().optional(),
  pieces: z.number().int().nonnegative().optional(),
});
export type QuoteFreightInput = z.infer<typeof QuoteFreightInputSchema>;

export const FreightQuoteSchema = z.object({
  rateCardId: IdSchema.nullable(),
  rateRuleId: IdSchema.nullable(),
  basis: RateBasisSchema,
  billableQuantity: z.number().nonnegative(),
  unitPrice: MoneySchema.nullable(),
  computedAmount: MoneySchema,
  minimumApplied: z.boolean(),
  amount: MoneySchema,
});
export type FreightQuote = z.infer<typeof FreightQuoteSchema>;

export const FileObjectSchema = z.object({
  id: IdSchema,
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: TimestampSchema,
});
export type FileObject = z.infer<typeof FileObjectSchema>;

export const ShipmentMetricsSchema = z.object({
  weightKg: z.number().nonnegative(),
  volumeM3: z.number().nonnegative(),
  pieces: z.number().int().nonnegative(),
});
export type ShipmentMetrics = z.infer<typeof ShipmentMetricsSchema>;

export const StatementStatusSchema = z.enum(["DRAFT", "LOCKED"]);
export type StatementStatus = z.infer<typeof StatementStatusSchema>;

export const StatementSchema = z.object({
  id: IdSchema,
  statementNo: z.string(),
  customerId: CustomerIdSchema,
  periodStart: DateOnlySchema,
  periodEnd: DateOnlySchema,
  status: StatementStatusSchema,
  totalAmount: MoneySchema,
  chargeCount: z.number().int().nonnegative(),
  createdAt: TimestampSchema,
  lockedAt: TimestampSchema.nullable(),
});
export type Statement = z.infer<typeof StatementSchema>;

export const StatementLineSchema = z.object({
  id: IdSchema,
  statementId: IdSchema,
  chargeId: IdSchema,
  orderId: OrderIdSchema,
  waybillNo: z.string().nullable(),
  description: z.string(),
  amount: MoneySchema,
  chargeCreatedAt: TimestampSchema,
});
export type StatementLine = z.infer<typeof StatementLineSchema>;

export const StatementDetailSchema = StatementSchema.extend({
  lines: z.array(StatementLineSchema),
});
export type StatementDetail = z.infer<typeof StatementDetailSchema>;

export const CreateStatementInputSchema = z.object({
  customerId: CustomerIdSchema,
  periodStart: DateOnlySchema,
  periodEnd: DateOnlySchema,
  currency: z.string().length(3).optional(),
});
export type CreateStatementInput = z.infer<typeof CreateStatementInputSchema>;

export const InvoiceStatusSchema = z.enum(["ISSUED"]);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const InvoiceSchema = z.object({
  id: IdSchema,
  statementId: IdSchema,
  statementNo: z.string(),
  invoiceNo: z.string(),
  customerId: CustomerIdSchema,
  periodStart: DateOnlySchema,
  periodEnd: DateOnlySchema,
  status: InvoiceStatusSchema,
  totalAmount: MoneySchema,
  /** Tax included in totalAmount; absent/zero when no rate applied. */
  taxAmount: MoneySchema.optional(),
  taxRateId: IdSchema.nullable().optional(),
  taxRateName: z.string().nullable().optional(),
  issuedAt: TimestampSchema,
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const InvoiceDetailSchema = InvoiceSchema.extend({
  lines: z.array(StatementLineSchema),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;

export const CreateInvoiceInputSchema = z.object({
  statementId: IdSchema,
});
export type CreateInvoiceInput = z.infer<typeof CreateInvoiceInputSchema>;

export const ChargeSchema = z.object({
  id: IdSchema,
  customerId: CustomerIdSchema.nullable(),
  orderId: OrderIdSchema,
  waybillNo: z.string().nullable(),
  description: z.string(),
  amount: MoneySchema,
  rateCardId: IdSchema.nullable(),
  rateRuleId: IdSchema.nullable(),
  basis: RateBasisSchema.nullable(),
  billableQuantity: z.number().nonnegative().nullable(),
  unitPrice: MoneySchema.nullable(),
  minimumApplied: z.boolean().nullable(),
  originCity: z.string().nullable(),
  destinationCity: z.string().nullable(),
  carrierId: IdSchema.nullable(),
  carrierName: z.string().nullable(),
  createdAt: TimestampSchema,
});
export type Charge = z.infer<typeof ChargeSchema>;

/* ------------------------------------------------------------------ reporting */

export const ReportingGroupBySchema = z.enum(["customer", "route", "day"]);
export type ReportingGroupBy = z.infer<typeof ReportingGroupBySchema>;

export const ReportingSummaryQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  groupBy: ReportingGroupBySchema.default("customer"),
  customerId: IdSchema.optional(),
});
export type ReportingSummaryQuery = z.infer<typeof ReportingSummaryQuerySchema>;

export const ReportingSummaryRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  orderCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
  revenueAmount: z.number().int(),
  currency: z.string().length(3),
});
export type ReportingSummaryRow = z.infer<typeof ReportingSummaryRowSchema>;

export const ReportingSummarySchema = z.object({
  from: z.string(),
  to: z.string(),
  groupBy: ReportingGroupBySchema,
  rows: z.array(ReportingSummaryRowSchema),
});
export type ReportingSummary = z.infer<typeof ReportingSummarySchema>;

export const ReportingOperationsGroupBySchema = z.enum(["warehouse", "customer", "day"]);
export type ReportingOperationsGroupBy = z.infer<typeof ReportingOperationsGroupBySchema>;

export const ReportingOperationsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  groupBy: ReportingOperationsGroupBySchema.default("warehouse"),
  customerId: IdSchema.optional(),
});
export type ReportingOperationsQuery = z.infer<typeof ReportingOperationsQuerySchema>;

export const ReportingOperationsRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  orderCount: z.number().int().nonnegative(),
  shippedCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
  avgShipHours: z.number().nullable(),
  avgDeliveryHours: z.number().nullable(),
});
export type ReportingOperationsRow = z.infer<typeof ReportingOperationsRowSchema>;

export const ReportingOperationsSchema = z.object({
  from: z.string(),
  to: z.string(),
  groupBy: ReportingOperationsGroupBySchema,
  rows: z.array(ReportingOperationsRowSchema),
});
export type ReportingOperations = z.infer<typeof ReportingOperationsSchema>;

export const ReportingKpiQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  groupBy: ReportingOperationsGroupBySchema.default("warehouse"),
  customerId: IdSchema.optional(),
});
export type ReportingKpiQuery = z.infer<typeof ReportingKpiQuerySchema>;

export const ReportingKpiRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  orderCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
  promisedDeliveredCount: z.number().int().nonnegative(),
  onTimeDeliveredCount: z.number().int().nonnegative(),
  perfectOrderCount: z.number().int().nonnegative(),
  exceptionCount: z.number().int().nonnegative(),
  otifRate: z.number().nullable(),
  perfectOrderRate: z.number().nullable(),
  exceptionRate: z.number().nullable(),
});
export type ReportingKpiRow = z.infer<typeof ReportingKpiRowSchema>;

export const ReportingKpiSchema = z.object({
  from: z.string(),
  to: z.string(),
  groupBy: ReportingOperationsGroupBySchema,
  rows: z.array(ReportingKpiRowSchema),
});
export type ReportingKpi = z.infer<typeof ReportingKpiSchema>;

export const ReportingDefinitionSourceSchema = z.enum(["summary", "operations", "kpi"]);
export type ReportingDefinitionSource = z.infer<typeof ReportingDefinitionSourceSchema>;

export const ReportingDefinitionGroupBySchema = z.enum([
  "customer",
  "route",
  "day",
  "warehouse",
]);
export type ReportingDefinitionGroupBy = z.infer<typeof ReportingDefinitionGroupBySchema>;

export const ReportingDefinitionSchema = z.object({
  id: IdSchema,
  name: z.string(),
  description: z.string().nullable(),
  source: ReportingDefinitionSourceSchema,
  groupBy: ReportingDefinitionGroupBySchema,
  createdBy: IdSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type ReportingDefinition = z.infer<typeof ReportingDefinitionSchema>;

export const CreateReportingDefinitionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).nullable().optional(),
    source: ReportingDefinitionSourceSchema,
    groupBy: ReportingDefinitionGroupBySchema.optional(),
  })
  .strict();
export type CreateReportingDefinitionInput = z.infer<
  typeof CreateReportingDefinitionInputSchema
>;

export const UpdateReportingDefinitionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    source: ReportingDefinitionSourceSchema.optional(),
    groupBy: ReportingDefinitionGroupBySchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");
export type UpdateReportingDefinitionInput = z.infer<
  typeof UpdateReportingDefinitionInputSchema
>;

export const RunReportingDefinitionInputSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    customerId: IdSchema.optional(),
  })
  .strict();
export type RunReportingDefinitionInput = z.infer<typeof RunReportingDefinitionInputSchema>;
