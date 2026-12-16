import type {
  Carrier,
  CarrierContract,
  CarrierRateQuery,
  CarrierRateQuote,
  FileObject,
  ShipmentDetail,
  ShipmentMetrics,
  ShipmentLine,
  ShipmentLineInput,
  ShipmentLineQuantityInput,
  CreateWaybillInput,
  Customer,
  Item,
  Shipment,
  Stock,
  TrackingEvent,
  Waybill,
  Warehouse,
} from "./dto.ts";
import type { Money } from "./common.ts";

export interface StockLineInput {
  itemId: string;
  quantity: number;
  batch?: string;
  expiryDate?: string;
}

export interface StockShortage {
  itemId: string;
  requested: number;
  available: number;
}

export interface StockCheckResult {
  ok: boolean;
  shortages: StockShortage[];
}

/**
 * Inventory port implemented by the inbound (storage) module. Orders only see
 * this interface; they never read inventory tables.
 */
export interface StockPort {
  receiveStock(input: {
    tenantId: string;
    warehouseId: string;
    itemId: string;
    quantity: number;
    batch?: string;
    expiryDate?: string;
  }): Promise<Stock>;
  checkAvailability(tenantId: string, warehouseId: string, lines: StockLineInput[]): Promise<StockCheckResult>;
  allocate(tenantId: string, orderId: string, warehouseId: string, lines: StockLineInput[]): Promise<void>;
  release(tenantId: string, orderId: string): Promise<void>;
  /** Convert an allocation into a physical stock movement (goods left the warehouse). */
  commit(tenantId: string, orderId: string): Promise<void>;
  listStock(tenantId: string, warehouseId?: string): Promise<Stock[]>;
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

export interface CreateShipmentInput {
  tenantId: string;
  orderId: string;
  warehouseId: string;
  lines?: ShipmentLineInput[];
}

export interface OutboundPort {
  createShipment(input: CreateShipmentInput): Promise<Shipment>;
  getShipment(tenantId: string, shipmentId: string): Promise<ShipmentDetail | null>;
  listLines(tenantId: string, shipmentId: string): Promise<ShipmentLine[]>;
  setShipmentLines(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineInput[],
  ): Promise<ShipmentDetail>;
  confirmPick(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineQuantityInput[],
  ): Promise<ShipmentDetail>;
  confirmPack(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineQuantityInput[],
  ): Promise<ShipmentDetail>;
  markDispatched(tenantId: string, shipmentId: string): Promise<void>;
  markDelivered(tenantId: string, shipmentId: string): Promise<void>;
  list(tenantId: string): Promise<Shipment[]>;
}

/** Transport port implemented by the transport module. */
export interface TransportPort {
  createWaybill(input: { tenantId: string; payload: CreateWaybillInput }): Promise<Waybill>;
  updateStatus(tenantId: string, waybillNo: string, status: Waybill["status"]): Promise<void>;
  getByWaybillNo(tenantId: string, waybillNo: string): Promise<Waybill | null>;
  getByWaybillNoAnyTenant(waybillNo: string): Promise<Waybill | null>;
  /** Optional driver lookup used by driver-scoped tracking routes. */
  getDriverUserId?(tenantId: string, waybillNo: string): Promise<string | null>;
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

/** Outstanding receivables for one customer, grouped by currency (minor units). */
export interface CustomerOutstanding {
  currency: string;
  amount: number;
}

/** Billing port implemented by the billing module. */
export interface BillingPort {
  createCharge(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    waybillNo?: string;
    description: string;
    amount: Money;
    originCity?: string | null;
    destinationCity?: string | null;
    carrierId?: string | null;
    carrierName?: string | null;
  }): Promise<void>;
  /** Optional credit check input; absent means the module cannot enforce credit. */
  customerOutstanding?(tenantId: string, customerId: string): Promise<CustomerOutstanding[]>;
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

/** Configured credit limit for a customer (minor units of `currency`). */
export interface CustomerCredit {
  limit: number;
  currency: string;
}

/** Master data port implemented by the mdm module. */
export interface MdmPort {
  getCustomer(tenantId: string, customerId: string): Promise<Customer | null>;
  /** Optional credit lookup used by order submission; absent means no limit. */
  getCustomerCredit?(tenantId: string, customerId: string): Promise<CustomerCredit | null>;
  getWarehouse(tenantId: string, warehouseId: string): Promise<Warehouse | null>;
  /** Optional bulk lookup used by sourcing and other cross-warehouse flows. */
  listWarehouses?(tenantId: string): Promise<Warehouse[]>;
  getItem(tenantId: string, itemId: string): Promise<Item | null>;
  getItemBySku(tenantId: string, sku: string): Promise<Item | null>;
  getDefaultCarrier(tenantId: string): Promise<Carrier | null>;
  getCarrier(tenantId: string, carrierId: string): Promise<Carrier | null>;
  /** Latest non-archived contract covering `on` (UTC calendar day, default today). */
  getActiveCarrierContract(
    tenantId: string,
    carrierId: string,
    on?: string,
  ): Promise<CarrierContract | null>;
  /** Optional qualification lookup used by transport for dangerous goods checks. */
  hasActiveCarrierQualification?(
    tenantId: string,
    carrierId: string,
    type: "LICENSE" | "INSURANCE" | "CERTIFICATE" | "HAZMAT",
    on?: string,
  ): Promise<boolean>;
  quoteCarrierRates(tenantId: string, query: CarrierRateQuery): Promise<CarrierRateQuote[]>;
  itemNames(tenantId: string, itemIds: string[]): Promise<Map<string, string>>;
  customerNames(tenantId: string, customerIds: string[]): Promise<Map<string, string>>;
  warehouseNames(tenantId: string, warehouseIds: string[]): Promise<Map<string, string>>;
}

/** Tracking port implemented by the tracking module. */
export interface TrackingPort {
  appendEvent(tenantId: string, event: Omit<TrackingEvent, "id">): Promise<TrackingEvent>;
  listEvents(tenantId: string, waybillNo: string): Promise<TrackingEvent[]>;
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

/** Document/number sequence port implemented by the platform module. */
export interface ReferencePort {
  next(tenantId: string, name: string): Promise<number>;
}

/** Audit trail port implemented by the platform module. */
export interface AuditPort {
  record(input: {
    tenantId: string;
    actorUserId?: string;
    action: string;
    entity: string;
    entityId?: string;
    data?: unknown;
  }): Promise<void>;
}

export interface SaveFileInput {
  tenantId: string;
  ownerEntity?: string;
  ownerId?: string;
  filename: string;
  contentType: string;
  data: Uint8Array;
  uploadedBy?: string;
}

export interface StoredFile {
  meta: FileObject;
  data: Uint8Array;
}

/** Durable binary storage implemented by the platform module. */
export interface FilePort {
  save(input: SaveFileInput): Promise<FileObject>;
  get(tenantId: string, fileId: string): Promise<StoredFile | null>;
}

export interface OrdersPort {
  getShipmentMetrics(tenantId: string, orderId: string): Promise<ShipmentMetrics | null>;
  /** Customer that owns the order, used for object-level file authorization. */
  getOrderCustomer(tenantId: string, orderId: string): Promise<string | null>;
  /** Optional customer-scoped order ids for inventory visibility views. */
  listCustomerOrderIds?(tenantId: string, customerId: string, limit?: number): Promise<string[]>;
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

/** Optional platform identity/support helpers exposed to other modules. */
export interface PlatformPort {
  /** Optional check used before merging customer records. */
  hasCustomerReferences?(tenantId: string, customerId: string): Promise<boolean>;
}

export interface Ports {
  orders: OrdersPort;
  files: FilePort;
  stock: StockPort;
  outbound: OutboundPort;
  transport: TransportPort;
  billing: BillingPort;
  mdm: MdmPort;
  tracking: TrackingPort;
  reference: ReferencePort;
  audit: AuditPort;
  platform?: PlatformPort;
}
