import type {
  Carrier,
  Charge,
  CreateInvoiceInput,
  CreateOrderInput,
  CreateRateCardInput,
  CreateRateRuleInput,
  CreateStatementInput,
  CreateTrackingEventInput,
  Customer,
  FreightQuote,
  Invoice,
  InvoiceDetail,
  Item,
  Money,
  Order,
  OrderLineInput,
  OrderStatus,
  Page,
  Pod,
  PublicTracking,
  RateCard,
  RateRule,
  CreateReportingDefinitionInput,
  ReportingDefinition,
  ReportingGroupBy,
  ReportingKpi,
  ReportingOperations,
  ReportingOperationsGroupBy,
  ReportingSummary,
  UpdateReportingDefinitionInput,
  Statement,
  StatementDetail,
  Shipment,
  Stock,
  StockShortage,
  TrackingEvent,
  Waybill,
  Warehouse,
} from "@logistics/contracts";

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, body: ApiErrorBody | null) {
    super(body?.error.message ?? `request failed with ${status}`);
    this.name = "ApiError";
    this.code = body?.error.code ?? "INTERNAL";
    this.status = status;
    this.details = body?.error.details;
  }
}

export interface Principal {
  userId: string;
  tenantId: string;
  username: string;
  roles: string[];
  permissions: string[];
  customerId?: string;
}

/** One entry in an order's audit timeline. */
export interface OrderTimelineEntry {
  type: "CREATED" | "REVISION";
  revision: number | null;
  createdAt: string;
  actorUserId: string | null;
  status: OrderStatus;
  lineCount: number;
  waybillNo: string | null;
}

export interface WarehouseSourcingItem {
  warehouse: Warehouse;
  available: boolean;
  shortages: StockShortage[];
}

export interface CustomerStockItem {
  orderId: string;
  itemId: string;
  itemName: string | null;
  warehouseId: string;
  batch: string;
  allocatedQuantity: number;
}

/** Platform dependency health snapshot. */
export interface PlatformHealth {
  status: "ok" | "degraded" | "unhealthy";
  database: { ok: boolean; latencyMs: number };
  outbox: { pending: number | null; oldestAgeSeconds: number | null };
  storage: { usedBytes: number | null; fileCount: number | null };
  uptimeSeconds: number;
  issues: string[];
}

/** Read-only catalog available to a bound customer. */
export interface CustomerCatalog {
  warehouses: Array<{ id: string; code: string; name: string; city: string }>;
  items: Array<{ id: string; sku: string; name: string; unit: string }>;
}

export type CycleCountStatus = "DRAFT" | "COUNTING" | "REVIEW" | "COMPLETED" | "CANCELLED";

export interface CycleCountSummary {
  id: string;
  warehouseId: string;
  status: CycleCountStatus;
  lineCount: number;
  countedLines: number;
  createdAt: string;
  completedAt: string | null;
}

export interface CycleCountLine {
  id: string;
  stockId: string;
  itemId: string;
  itemName: string;
  batch: string | null;
  expectedQty: number;
  countedQty: number | null;
  difference: number | null;
}

export interface CycleCount extends CycleCountSummary {
  lines: CycleCountLine[];
}

export interface TrackingAlert {
  waybillNo: string;
  kind: "STALE" | "DWELL";
  lastStatus: string;
  lastLocation: string | null;
  since: string;
  hours: number;
}

export interface TemperatureAlert {
  id: string;
  waybillNo: string;
  celsius: number;
  recordedAt: string;
  location: string | null;
  direction: "HIGH" | "LOW";
  minC: number;
  maxC: number;
}

export interface DriverUser {
  id: string;
  username: string;
  email: string;
}

export interface DriverWaybill {
  id: string;
  waybillNo: string;
  orderId: string;
  customerId: string;
  status: string;
  originCity: string;
  destinationCity: string;
  estimatedDelivery: string | null;
  createdAt: string;
}

export interface DriverWaybillDetail {
  waybill: DriverWaybill;
  events: TrackingEvent[];
  pods: Pod[];
}

export interface ChangeRequest {
  id: string;
  entityType: "customer" | "item" | "carrier";
  entityId: string;
  changes: Record<string, unknown>;
  status: "PENDING" | "APPROVED" | "REJECTED";
  proposedBy: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface DispatchMessage {
  id: string;
  waybillNo: string;
  body: string;
  fromDriver: boolean;
  senderUserId: string;
  senderUsername: string;
  createdAt: string;
}

export type DriverExpenseCategory = "TOLL" | "FUEL" | "PARKING" | "OTHER";
export type DriverExpenseStatus = "SUBMITTED" | "APPROVED" | "REJECTED";

export interface DriverExpense {
  id: string;
  waybillNo: string;
  driverUserId: string;
  category: DriverExpenseCategory;
  amount: number;
  currency: string;
  incurredOn: string;
  note: string | null;
  status: DriverExpenseStatus;
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface CreateDriverExpenseInput {
  category: DriverExpenseCategory;
  amount: number;
  currency: string;
  incurredOn: string;
  note?: string;
}

export interface CustomerTeamUser {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  active: boolean;
  customerAdmin: boolean;
  createdAt: string;
}

export interface StockLocation {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  active: boolean;
  createdAt: string;
}

export interface ItemZoneRule {
  itemId: string;
  itemName: string;
  zone: string;
  updatedAt: string;
}

export type DockAppointmentStatus = "BOOKED" | "CANCELLED";

export interface DockAppointment {
  id: string;
  warehouseId: string;
  dockCode: string;
  startsAt: string;
  endsAt: string;
  carrierName: string | null;
  waybillNo: string | null;
  customerId: string | null;
  status: DockAppointmentStatus;
  createdAt: string;
}

export type PickWaveStatus = "OPEN" | "PICKING" | "COMPLETED" | "CANCELLED";

export interface PickWave {
  id: string;
  warehouseId: string;
  status: PickWaveStatus;
  shipmentCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
}

export interface PickWaveShipment {
  id: string;
  orderId: string;
  waybillNo: string | null;
  status: Shipment["status"];
  lineCount: number;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

export interface PickWaveItem {
  itemId: string;
  itemName: string;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

export interface PickWaveDetail extends PickWave {
  shipments: PickWaveShipment[];
  items: PickWaveItem[];
}

export interface WarehouseFlowRow {
  date: string;
  warehouseId: string;
  inboundQuantity: number;
  outboundQuantity: number;
  netQuantity: number;
}

export interface WarehouseDwellRow {
  warehouseId: string;
  units: number;
  averageDays: number;
}

export interface WarehouseFlowReport {
  from: string;
  to: string;
  rows: WarehouseFlowRow[];
  dwell: WarehouseDwellRow[];
}

export interface PutawaySuggestion {
  locationId: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  currentUnits: number;
  remainingCapacity: number | null;
  zoneMatch: boolean;
  score: number;
}

export type AsnStatus = "EXPECTED" | "PARTIAL" | "RECEIVED" | "CANCELLED";

export interface AsnLine {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
  batch: string | null;
  expiryDate: string | null;
}

export interface AsnSummary {
  id: string;
  asnNo: string;
  warehouseId: string;
  supplierName: string;
  expectedAt: string;
  status: AsnStatus;
  lineCount: number;
  totalQuantity: number;
  receivedQuantity: number;
  createdAt: string;
  updatedAt: string;
}

export interface Asn extends AsnSummary {
  lines: AsnLine[];
}

export interface CreateAsnInput {
  asnNo: string;
  warehouseId: string;
  supplierName: string;
  expectedAt: string;
  lines: Array<{
    itemId: string;
    quantity: number;
    batch?: string;
    expiryDate?: string;
  }>;
}

export interface ReceiveAsnInput {
  lines: Array<{ lineId: string; quantity: number }>;
}

export type ReturnStatus = "RECEIVED" | "DISPOSED";
export type ReturnDisposition = "GOOD" | "SCRAP" | "REPAIR";

export interface ReturnLineView {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  quantity: number;
  batch: string | null;
  expiryDate: string | null;
  disposition: ReturnDisposition | null;
}

export interface ReturnSummary {
  id: string;
  returnNo: string;
  customerId: string | null;
  originalOrderNo: string | null;
  warehouseId: string;
  status: ReturnStatus;
  lineCount: number;
  totalQuantity: number;
  createdAt: string;
  disposedAt: string | null;
}

export interface ReturnReceipt extends ReturnSummary {
  lines: ReturnLineView[];
}

export interface CreateReturnInput {
  returnNo: string;
  customerId?: string;
  originalOrderNo?: string;
  warehouseId: string;
  lines: Array<{
    itemId: string;
    quantity: number;
    batch?: string;
    expiryDate?: string;
  }>;
}

export interface DisposeReturnInput {
  lines: Array<{ lineId: string; disposition: ReturnDisposition }>;
}

export interface CarrierRate {
  id: string;
  carrierId: string;
  carrierName: string;
  originCity: string;
  destinationCity: string;
  serviceLevel: string;
  transitDays: number;
  amount: { amount: number; currency: string };
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  createdAt: string;
}

export interface CarrierRateInput {
  carrierId: string;
  originCity: string;
  destinationCity: string;
  serviceLevel?: string;
  transitDays?: number;
  amount: { amount: number; currency: string };
  validFrom?: string | null;
  validTo?: string | null;
}

export type SurchargeKind = "FIXED" | "PERCENT";

export interface SurchargeRule {
  id: string;
  customerId: string | null;
  originCity: string | null;
  destinationCity: string | null;
  kind: SurchargeKind;
  amount: Money | null;
  percentBp: number | null;
  indexName: string | null;
  validFrom: string | null;
  validTo: string | null;
  note: string;
  active: boolean;
  createdAt: string;
}

export interface CreateSurchargeRuleInput {
  customerId?: string | null;
  originCity?: string | null;
  destinationCity?: string | null;
  kind?: SurchargeKind;
  amount?: Money;
  percentBp?: number;
  indexName?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  note: string;
}

export interface IndexRate {
  id: string;
  name: string;
  period: string;
  percentBp: number;
  createdAt: string;
}

export interface CreateIndexRateInput {
  name: string;
  period: string;
  percentBp: number;
}

export interface Budget {
  id: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  /** Amount in minor units of the currency (for example cents). */
  amount: number;
  note: string | null;
  createdAt: string;
}

export interface CreateBudgetInput {
  periodFrom: string;
  periodTo: string;
  currency: string;
  /** Amount in minor units of the currency (for example cents). */
  amount: number;
  note?: string | null;
}

export type UpdateBudgetInput = Partial<CreateBudgetInput>;

export interface BudgetVarianceRow {
  currency: string;
  /** Amounts in minor units of the currency (for example cents). */
  budget: number;
  revenue: number;
  cost: number;
  difference: number;
  utilization: number | null;
}

export interface BudgetVarianceReport {
  from: string | null;
  to: string | null;
  rows: BudgetVarianceRow[];
}

export type CarrierSettlementStatus = "PENDING" | "APPROVED" | "PAID" | "DISPUTED";export interface CarrierCostSettlement {
  costId: string;
  orderId: string;
  waybillNo: string | null;
  carrierId: string | null;
  carrierName: string | null;
  customerId: string;
  amount: Money;
  incurredOn: string;
  description: string | null;
  status: CarrierSettlementStatus;
  approvedAt: string | null;
  approvedBy: string | null;
  paidAt: string | null;
  paymentReference: string | null;
  updatedAt: string;
}

export interface UpdateCarrierSettlementInput {
  status: CarrierSettlementStatus;
  paymentReference?: string | null;
}

export interface PlatformUser {
  id: string;
  username: string;
  email: string;
  active: boolean;
  customerId: string | null;
  customerStatus: string;
  roles: string[];
  createdAt: string;
}

export type InviteStatus = "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";

export interface UserInvite {
  id: string;
  email: string;
  roles: string[];
  status: InviteStatus;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  inviteUrl?: string;
}

export interface TenantSettings {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  brandName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  supportNote?: string | null;
}

export interface DuplicateCustomer {
  id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface DuplicateCustomerGroup {
  key: string;
  matchType: "name" | "email" | "phone";
  customers: DuplicateCustomer[];
}

export interface ReportingDefinitionRunInput {
  from: string;
  to: string;
  customerId?: string;
}

export type ReportingDefinitionRun =
  | { definition: ReportingDefinition; report: ReportingSummary }
  | { definition: ReportingDefinition; report: ReportingOperations }
  | { definition: ReportingDefinition; report: ReportingKpi };

export interface UpdateTenantSettingsInput {
  name?: string;
  timezone?: string;
  currency?: string;
  locale?: string;
  brandName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  supportNote?: string | null;
}

export interface PublicBranding {
  tenantSlug: string;
  brandName: string;
  logoUrl: string | null;
  primaryColor: string | null;
  supportNote: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  data: unknown;
  createdAt: string;
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken?: () => string | null;
}

export function createApiClient({ baseUrl, getToken }: ApiClientOptions) {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = getToken?.() ?? null;
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const parsed = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) throw new ApiError(response.status, parsed as ApiErrorBody | null);
    return parsed as T;
  }

  const get = <T>(path: string) => request<T>("GET", path);
  const post = <T>(path: string, body?: unknown) => request<T>("POST", path, body);

  async function requestText(method: string, path: string): Promise<string> {
    const token = getToken?.() ?? null;
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await response.text();
    if (!response.ok) {
      const parsed = text ? (JSON.parse(text) as unknown) : null;
      throw new ApiError(response.status, parsed as ApiErrorBody | null);
    }
    return text;
  }

  async function requestBlob(
    path: string,
    options: { method?: string; body?: unknown } = {},
  ): Promise<Blob> {
    const token = getToken?.() ?? null;
    const response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers: {
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok) {
      const text = await response.text();
      const parsed = text ? (JSON.parse(text) as unknown) : null;
      throw new ApiError(response.status, parsed as ApiErrorBody | null);
    }
    return response.blob();
  }

  const auditQuery = (
    query: {
      action?: string;
      entity?: string;
      entityId?: string;
      actorUserId?: string;
      limit?: number;
      offset?: number;
    } = {},
    format?: "csv" | "json",
  ) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    if (format) params.set("format", format);
    return params.toString() ? `?${params.toString()}` : "";
  };

  const statementQuery = (query: { status?: string; customerId?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.status) params.set("status", query.status);
    if (query.customerId) params.set("customerId", query.customerId);
    return params.toString() ? `?${params.toString()}` : "";
  };

  return {
    auth: {
      login: (input: { login: string; password: string }) =>
        post<{ token: string; refreshToken: string; principal: Principal }>("/api/v1/auth/login", input),
      register: (input: { username: string; email: string; password: string }) =>
        post<{ token: string; refreshToken: string; principal: Principal }>("/api/v1/auth/register", input),
      refresh: (refreshToken: string) =>
        post<{ token: string; refreshToken: string; principal: Principal }>("/api/v1/auth/refresh", {
          refreshToken,
        }),
      logout: (refreshToken: string) =>
        request<void>("POST", "/api/v1/auth/logout", { refreshToken }),
      requestPasswordReset: (email: string) =>
        post<{ ok: true }>("/api/v1/auth/password-reset/request", { email }),
      confirmPasswordReset: (token: string, password: string) =>
        post<{ ok: true }>("/api/v1/auth/password-reset/confirm", { token, password }),
      acceptInvite: (input: { token: string; username: string; password: string }) =>
        post<{ ok: true }>("/api/v1/auth/accept-invite", input),
      validateInvite: (token: string) =>
        get<{ valid: boolean }>(
          `/api/v1/auth/invites/${encodeURIComponent(token)}/validate`,
        ),
      me: () =>
        get<{
          principal: Principal;
          customer: { id: string; code: string; name: string } | null;
        }>("/api/v1/auth/me"),
    },
    branding: () => get<PublicBranding>("/api/v1/public/branding"),
    reporting: {
      summary: (query: { from: string; to: string; groupBy?: ReportingGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return get<ReportingSummary>(`/api/v1/reporting/summary?${params.toString()}`);
      },
      operations: (query: { from: string; to: string; groupBy?: ReportingOperationsGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return get<ReportingOperations>(`/api/v1/reporting/operations?${params.toString()}`);
      },
      exportSummaryCsv: (query: { from: string; to: string; groupBy?: ReportingGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return requestText("GET", `/api/v1/reporting/summary/export?${params.toString()}`);
      },
      exportOperationsCsv: (query: {
        from: string;
        to: string;
        groupBy?: ReportingOperationsGroupBy;
      }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return requestText("GET", `/api/v1/reporting/operations/export?${params.toString()}`);
      },
      kpi: (query: { from: string; to: string; groupBy?: ReportingOperationsGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return get<ReportingKpi>(`/api/v1/reporting/kpi?${params.toString()}`);
      },
      exportSummaryPdf: (query: { from: string; to: string; groupBy?: ReportingGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return requestBlob(`/api/v1/reporting/summary/export.pdf?${params.toString()}`);
      },
      exportOperationsPdf: (query: {
        from: string;
        to: string;
        groupBy?: ReportingOperationsGroupBy;
      }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return requestBlob(`/api/v1/reporting/operations/export.pdf?${params.toString()}`);
      },
      exportKpiPdf: (query: { from: string; to: string; groupBy?: ReportingOperationsGroupBy }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.groupBy) params.set("groupBy", query.groupBy);
        return requestBlob(`/api/v1/reporting/kpi/export.pdf?${params.toString()}`);
      },
      definitions: () => get<{ items: ReportingDefinition[] }>("/api/v1/reporting/definitions"),
      createDefinition: (input: CreateReportingDefinitionInput) =>
        post<ReportingDefinition>("/api/v1/reporting/definitions", input),
      updateDefinition: (id: string, input: UpdateReportingDefinitionInput) =>
        request<ReportingDefinition>(
          "PATCH",
          `/api/v1/reporting/definitions/${encodeURIComponent(id)}`,
          input,
        ),
      deleteDefinition: (id: string) =>
        request<{ ok: true }>(
          "DELETE",
          `/api/v1/reporting/definitions/${encodeURIComponent(id)}`,
        ),
      runDefinition: (id: string, input: ReportingDefinitionRunInput) =>
        post<ReportingDefinitionRun>(
          `/api/v1/reporting/definitions/${encodeURIComponent(id)}/run`,
          input,
        ),
    },
    notifications: {
      list: () => get<{ items: Array<{ id: string; type: string; title: string; body: string; readAt: string | null; createdAt: string }> }>("/api/v1/notifications"),
      markRead: (id: string) => request<{ ok: boolean }>("PATCH", `/api/v1/notifications/${encodeURIComponent(id)}/read`),
      markAllRead: () => post<{ ok: boolean; updated: number }>("/api/v1/notifications/read-all"),
      preferences: () => get<{ items: Array<{ type: string; in_app: boolean; email: boolean }> }>("/api/v1/notifications/preferences"),
      updatePreference: (type: string, input: { in_app: boolean; email: boolean }) =>
        request<{ type: string; in_app: boolean; email: boolean }>("PUT", `/api/v1/notifications/preferences/${encodeURIComponent(type)}`, input),
    },
    platform: {
      health: () => get<PlatformHealth>("/api/v1/platform/health"),
      tenant: () => get<TenantSettings>("/api/v1/platform/tenant"),
      updateTenant: (input: UpdateTenantSettingsInput) =>
        request<TenantSettings>("PATCH", "/api/v1/platform/tenant", input),
      listUsers: (query: { status?: string; q?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: PlatformUser[] }>(`/api/v1/platform/users${suffix}`);
      },
      bindCustomer: (userId: string, input: { customerId: string }) =>
        post<{ ok: boolean }>(`/api/v1/platform/users/${encodeURIComponent(userId)}/bind-customer`, input),
      setUserRoles: (userId: string, roles: string[]) =>
        post<{ ok: boolean }>(`/api/v1/platform/users/${encodeURIComponent(userId)}/roles`, { roles }),
      listInvites: () => get<{ items: UserInvite[] }>("/api/v1/platform/invites"),
      createInvite: (input: { email: string; roles: string[] }) =>
        post<UserInvite>("/api/v1/platform/invites", input),
      revokeInvite: (id: string) =>
        request<{ ok: true }>("DELETE", `/api/v1/platform/invites/${encodeURIComponent(id)}`),
      listAuditLogs: (query: {
        action?: string;
        entity?: string;
        entityId?: string;
        actorUserId?: string;
        limit?: number;
        offset?: number;
      } = {}) =>
        get<{ items: AuditLogEntry[]; limit: number; offset: number }>(
          `/api/v1/platform/audit-logs${auditQuery(query)}`,
        ),
      exportAuditLogsCsv: (query: {
        action?: string;
        entity?: string;
        entityId?: string;
        actorUserId?: string;
        limit?: number;
        offset?: number;
      } = {}) => requestText("GET", `/api/v1/platform/audit-logs/export${auditQuery(query, "csv")}`),
      exportAuditLogsJson: (query: {
        action?: string;
        entity?: string;
        entityId?: string;
        actorUserId?: string;
        limit?: number;
        offset?: number;
      } = {}) =>
        get<{ items: AuditLogEntry[] }>(
          `/api/v1/platform/audit-logs/export${auditQuery(query, "json")}`,
        ),
    },
    mdm: {
      listChangeRequests: (query: { status?: string } = {}) => {
        const params = new URLSearchParams();
        if (query.status) params.set("status", query.status);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: ChangeRequest[] }>(`/api/v1/mdm/change-requests${suffix}`);
      },
      createChangeRequest: (input: {
        entityType: ChangeRequest["entityType"];
        entityId: string;
        changes: Record<string, unknown>;
      }) => post<ChangeRequest>("/api/v1/mdm/change-requests", input),
      approveChangeRequest: (id: string) =>
        post<ChangeRequest>(`/api/v1/mdm/change-requests/${encodeURIComponent(id)}/approve`),
      rejectChangeRequest: (id: string, input: { note?: string | null } = {}) =>
        post<ChangeRequest>(
          `/api/v1/mdm/change-requests/${encodeURIComponent(id)}/reject`,
          input,
        ),
      listCustomers: (query: { page?: number; pageSize?: number; q?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<Page<Customer>>(`/api/v1/mdm/customers${suffix}`);
      },
      createCustomer: (input: { name: string; city?: string; contactPhone?: string; email?: string }) =>
        post<Customer>("/api/v1/mdm/customers", input),
      duplicateCustomers: () =>
        get<{ items: DuplicateCustomerGroup[] }>("/api/v1/mdm/customers/duplicates"),
      mergeCustomer: (sourceCustomerId: string, targetCustomerId: string) =>
        post<Customer>(
          `/api/v1/mdm/customers/${encodeURIComponent(sourceCustomerId)}/merge`,
          { targetCustomerId },
        ),
      listWarehouses: () => get<{ items: Warehouse[] }>("/api/v1/mdm/warehouses"),
      createItem: (input: { sku: string; name: string; unit?: string; weightKg?: number; volumeM3?: number; batchTracked?: boolean; expiryTracked?: boolean }) =>
        post<Item>("/api/v1/mdm/items", input),
      listItems: (query: { page?: number; pageSize?: number; q?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<Page<Item>>(`/api/v1/mdm/items${suffix}`);
      },
      listCarriers: () => get<{ items: Carrier[] }>("/api/v1/mdm/carriers"),
      listCarrierRates: (query: {
        carrierId?: string;
        originCity?: string;
        destinationCity?: string;
        serviceLevel?: string;
        active?: boolean;
        page?: number;
        pageSize?: number;
      } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: CarrierRate[]; total: number }>(`/api/v1/mdm/carrier-rates${suffix}`);
      },
      createCarrierRate: (input: CarrierRateInput) =>
        post<CarrierRate>("/api/v1/mdm/carrier-rates", input),
      updateCarrierRate: (id: string, input: Partial<CarrierRateInput>) =>
        request<CarrierRate>("PATCH", `/api/v1/mdm/carrier-rates/${id}`, input),
      archiveCarrierRate: (id: string) =>
        post<{ ok: boolean }>(`/api/v1/mdm/carrier-rates/${id}/archive`),
      listCustomerContacts: (customerId: string) =>
        get<{ items: Array<{ id: string; customerId: string; name: string; email: string | null; phone: string | null; title: string | null; isPrimary: boolean; createdAt: string }> }>(
          `/api/v1/mdm/customers/${encodeURIComponent(customerId)}/contacts`,
        ),
      createCustomerContact: (customerId: string, input: { name: string; email?: string; phone?: string; title?: string; isPrimary?: boolean }) =>
        post<{ id: string }>(`/api/v1/mdm/customers/${encodeURIComponent(customerId)}/contacts`, input),
      updateCustomerContact: (customerId: string, contactId: string, input: { name?: string; email?: string | null; phone?: string | null; title?: string | null; isPrimary?: boolean }) =>
        request<{ id: string }>("PATCH", `/api/v1/mdm/customers/${encodeURIComponent(customerId)}/contacts/${encodeURIComponent(contactId)}`, input),
      deleteCustomerContact: (customerId: string, contactId: string) =>
        request<{ ok: boolean }>("DELETE", `/api/v1/mdm/customers/${encodeURIComponent(customerId)}/contacts/${encodeURIComponent(contactId)}`),
    },
    orders: {
      list: (query: {
        status?: string;
        q?: string;
        customerId?: string;
        page?: number;
        pageSize?: number;
      } = {}) => {
        const params = new URLSearchParams();
        if (query.status) params.set("status", query.status);
        if (query.q) params.set("q", query.q);
        if (query.customerId) params.set("customerId", query.customerId);
        if (query.page) params.set("page", String(query.page));
        if (query.pageSize) params.set("pageSize", String(query.pageSize));
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<Page<Order>>(`/api/v1/orders${suffix}`);
      },
      get: (id: string) => get<Order>(`/api/v1/orders/${id}`),
      create: (input: CreateOrderInput) => post<Order>("/api/v1/orders", input),
      approve: (id: string) => post<Order>(`/api/v1/orders/${encodeURIComponent(id)}/approve`),
      reject: (id: string, input: { reason?: string } = {}) =>
        post<Order>(`/api/v1/orders/${encodeURIComponent(id)}/reject`, input),
      updatePriority: (id: string, priority: number) =>
        request<Order>("PATCH", `/api/v1/orders/${encodeURIComponent(id)}/priority`, { priority }),
      allocateBatch: (input: { limit?: number } = {}) =>
        post<{
          allocated: Order[];
          skipped: Array<{ id: string; reference: string; reason: string }>;
        }>("/api/v1/orders/allocate-batch", input),
      split: (id: string, input: { lines: Array<{ lineId: string; quantity: number }> }) =>
        post<{ sourceOrder: Order; newOrder: Order }>(
          `/api/v1/orders/${encodeURIComponent(id)}/split`,
          input,
        ),
      source: (input: { lines: OrderLineInput[] }) =>
        post<{ items: WarehouseSourcingItem[] }>("/api/v1/orders/source", input),
      allocate: (id: string) => post<Order>(`/api/v1/orders/${id}/allocate`),
      ship: (id: string) => post<Order>(`/api/v1/orders/${id}/ship`),
      cancel: (id: string) => post<{ ok: boolean }>(`/api/v1/orders/${id}/cancel`),
      timeline: (id: string) =>
        get<{ items: OrderTimelineEntry[] }>(`/api/v1/orders/${encodeURIComponent(id)}/timeline`),
    },
    stock: {
      list: (warehouseId?: string, locationId?: string) => {
        const params = new URLSearchParams();
        if (warehouseId) params.set("warehouseId", warehouseId);
        if (locationId) params.set("locationId", locationId);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: Stock[] }>(`/api/v1/stock${suffix}`);
      },
      assignLocation: (stockId: string, locationId: string | null) =>
        post<{ stockId: string; locationId: string | null }>(
          `/api/v1/inbound/stock/${encodeURIComponent(stockId)}/location`,
          { locationId },
        ),
      receive: (input: {
        warehouseId: string;
        itemId: string;
        quantity: number;
        batch?: string;
        expiryDate?: string;
      }) => post<Stock>("/api/v1/stock/receive", input),
    },
    locations: {
      list: (warehouseId?: string) => {
        const suffix = warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : "";
        return get<{ items: StockLocation[] }>(`/api/v1/inbound/locations${suffix}`);
      },
      create: (input: {
        warehouseId: string;
        code: string;
        name: string;
        zone?: string;
        capacity?: number | null;
      }) => post<StockLocation>("/api/v1/inbound/locations", input),
      update: (
        id: string,
        input: {
          code?: string;
          name?: string;
          zone?: string;
          capacity?: number | null;
          active?: boolean;
        },
      ) =>
        request<StockLocation>("PATCH", `/api/v1/inbound/locations/${encodeURIComponent(id)}`, input),
    },
    putaway: {
      listZones: (query: { itemId?: string } = {}) => {
        const suffix = query.itemId ? `?itemId=${encodeURIComponent(query.itemId)}` : "";
        return get<{ items: ItemZoneRule[] }>(`/api/v1/inbound/item-zones${suffix}`);
      },
      putZone: (input: { itemId: string; zone: string }) =>
        request<ItemZoneRule>("PUT", "/api/v1/inbound/item-zones", input),
      deleteZone: (itemId: string) =>
        request<{ ok: boolean }>(
          "DELETE",
          `/api/v1/inbound/item-zones?itemId=${encodeURIComponent(itemId)}`,
        ),
      suggestions: (query: { warehouseId: string; itemId: string; quantity: number }) => {
        const params = new URLSearchParams({
          warehouseId: query.warehouseId,
          itemId: query.itemId,
          quantity: String(query.quantity),
        });
        return get<{ items: PutawaySuggestion[] }>(
          `/api/v1/inbound/putaway/suggestions?${params.toString()}`,
        );
      },
    },
    inbound: {
      asns: {
        list: (query: { warehouseId?: string; status?: AsnStatus } = {}) => {
          const params = new URLSearchParams();
          if (query.warehouseId) params.set("warehouseId", query.warehouseId);
          if (query.status) params.set("status", query.status);
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<{ items: AsnSummary[] }>(`/api/v1/inbound/asns${suffix}`);
        },
        get: (id: string) => get<Asn>(`/api/v1/inbound/asns/${encodeURIComponent(id)}`),
        create: (input: CreateAsnInput) => post<Asn>("/api/v1/inbound/asns", input),
        receive: (id: string, input: ReceiveAsnInput) =>
          post<Asn>(`/api/v1/inbound/asns/${encodeURIComponent(id)}/receive`, input),
        cancel: (id: string) =>
          request<Asn>("PATCH", `/api/v1/inbound/asns/${encodeURIComponent(id)}/cancel`),
      },
      returns: {
        list: (query: { status?: ReturnStatus; warehouseId?: string } = {}) => {
          const params = new URLSearchParams();
          if (query.status) params.set("status", query.status);
          if (query.warehouseId) params.set("warehouseId", query.warehouseId);
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<{ items: ReturnSummary[] }>(`/api/v1/inbound/returns${suffix}`);
        },
        get: (id: string) => get<ReturnReceipt>(`/api/v1/inbound/returns/${encodeURIComponent(id)}`),
        create: (input: CreateReturnInput) =>
          post<ReturnReceipt>("/api/v1/inbound/returns", input),
        dispose: (id: string, input: DisposeReturnInput) =>
          post<ReturnReceipt>(`/api/v1/inbound/returns/${encodeURIComponent(id)}/dispose`, input),
      },
      warehouseFlow: (query: { from: string; to: string; warehouseId?: string }) => {
        const params = new URLSearchParams({ from: query.from, to: query.to });
        if (query.warehouseId) params.set("warehouseId", query.warehouseId);
        return get<WarehouseFlowReport>(`/api/v1/inbound/warehouse-flow?${params.toString()}`);
      },
    },
    cycleCounts: {
      list: (query: { warehouseId?: string; status?: CycleCountStatus } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, value);
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: CycleCountSummary[] }>(`/api/v1/inbound/cycle-counts${suffix}`);
      },
      get: (id: string) => get<CycleCount>(`/api/v1/inbound/cycle-counts/${encodeURIComponent(id)}`),
      create: (input: { warehouseId: string; itemIds?: string[] }) =>
        post<CycleCount>("/api/v1/inbound/cycle-counts", input),
      updateLine: (id: string, lineId: string, input: { countedQuantity: number }) =>
        request<CycleCount>(
          "PATCH",
          `/api/v1/inbound/cycle-counts/${encodeURIComponent(id)}/lines/${encodeURIComponent(lineId)}`,
          input,
        ),
      submit: (id: string) =>
        post<CycleCount>(`/api/v1/inbound/cycle-counts/${encodeURIComponent(id)}/submit`),
      approve: (id: string) =>
        post<CycleCount>(`/api/v1/inbound/cycle-counts/${encodeURIComponent(id)}/approve`),
      cancel: (id: string) =>
        post<CycleCount>(`/api/v1/inbound/cycle-counts/${encodeURIComponent(id)}/cancel`),
    },
    shipments: {
      list: () => get<{ items: Shipment[] }>("/api/v1/shipments"),
    },
    pickWaves: {
      list: (query: { status?: PickWaveStatus; warehouseId?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, value);
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: PickWave[] }>(`/api/v1/pick-waves${suffix}`);
      },
      get: (id: string) => get<PickWaveDetail>(`/api/v1/pick-waves/${encodeURIComponent(id)}`),
      create: (input: { warehouseId: string; shipmentIds: string[] }) =>
        post<PickWaveDetail>("/api/v1/pick-waves", input),
      start: (id: string) =>
        post<PickWaveDetail>(`/api/v1/pick-waves/${encodeURIComponent(id)}/start`),
      complete: (id: string) =>
        post<PickWaveDetail>(`/api/v1/pick-waves/${encodeURIComponent(id)}/complete`),
      cancel: (id: string) =>
        request<PickWaveDetail>("PATCH", `/api/v1/pick-waves/${encodeURIComponent(id)}/cancel`),
    },
    waybills: {
      list: () => get<{ items: Waybill[] }>("/api/v1/waybills"),
      get: (waybillNo: string) => get<Waybill>(`/api/v1/waybills/${waybillNo}`),
      getDriver: (waybillNo: string) =>
        get<{ driverUserId: string | null }>(
          `/api/v1/waybills/${encodeURIComponent(waybillNo)}/driver`,
        ),
      assignDriver: (waybillId: string, driverUserId: string | null) =>
        request<Waybill>("PATCH", `/api/v1/waybills/${encodeURIComponent(waybillId)}/driver`, {
          driverUserId,
        }),
      listMessages: (waybillNo: string) =>
        get<{ items: DispatchMessage[] }>(
          `/api/v1/waybills/${encodeURIComponent(waybillNo)}/messages`,
        ),
      sendMessage: (waybillNo: string, body: string) =>
        post<DispatchMessage>(
          `/api/v1/waybills/${encodeURIComponent(waybillNo)}/messages`,
          { body },
        ),
    },
    driverUsers: () => get<{ items: DriverUser[] }>("/api/v1/driver-users"),
    driver: {
      waybills: () => get<{ items: DriverWaybill[] }>("/api/v1/driver/waybills"),
      waybill: (waybillNo: string) =>
        get<DriverWaybillDetail>(`/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}`),
      messages: (waybillNo: string) =>
        get<{ items: DispatchMessage[] }>(
          `/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/messages`,
        ),
      sendMessage: (waybillNo: string, body: string) =>
        post<DispatchMessage>(
          `/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/messages`,
          { body },
        ),
      expenses: (waybillNo: string) =>
        get<{ items: DriverExpense[] }>(
          `/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/expenses`,
        ),
      addExpense: (waybillNo: string, input: CreateDriverExpenseInput) =>
        post<DriverExpense>(
          `/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/expenses`,
          input,
        ),
      addEvent: (waybillNo: string, input: Omit<CreateTrackingEventInput, "waybillNo">) =>
        post<TrackingEvent>(
          `/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/events`,
          input,
        ),
      uploadPod: async (
        waybillNo: string,
        input: {
          file: Blob;
          filename?: string;
          kind?: Pod["kind"];
          note?: string;
          receivedBy?: string;
          capturedAt?: string;
        },
      ) => {
        const params = new URLSearchParams();
        if (input.kind) params.set("kind", input.kind);
        if (input.note) params.set("note", input.note);
        if (input.receivedBy) params.set("receivedBy", input.receivedBy);
        if (input.capturedAt) params.set("capturedAt", input.capturedAt);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        const form = new FormData();
        form.append("file", input.file, input.filename ?? "pod");
        const token = getToken?.() ?? null;
        const response = await fetch(
          `${baseUrl}/api/v1/driver/waybills/${encodeURIComponent(waybillNo)}/pods${suffix}`,
          {
            method: "POST",
            body: form,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        );
        const text = await response.text();
        const parsed = text ? (JSON.parse(text) as unknown) : null;
        if (!response.ok) throw new ApiError(response.status, parsed as ApiErrorBody | null);
        return parsed as Pod;
      },
    },
    tracking: {
      get: (waybillNo: string) =>
        get<{ waybill: Waybill; events: TrackingEvent[] }>(`/api/v1/tracking/${waybillNo}`),
      addEvent: (input: CreateTrackingEventInput) => post<TrackingEvent>("/api/v1/tracking/events", input),
      publicGet: (waybillNo: string) => get<PublicTracking>(`/api/v1/public/tracking/${waybillNo}`),
      alerts: (query: { staleHours?: number; dwellHours?: number; asOf?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: TrackingAlert[] }>(`/api/v1/tracking/alerts${suffix}`);
      },
      temperatureAlerts: (query: { from?: string; to?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, value);
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: TemperatureAlert[] }>(
          `/api/v1/tracking/temperature-alerts${suffix}`,
        );
      },
      scorecard: (carrierId: string, query: { from?: string; to?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, value);
        }
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{
          carrierId: string;
          from: string | null;
          to: string | null;
          totalWaybills: number;
          deliveredWaybills: number;
          exceptionWaybills: number;
          measuredDeliveries: number;
          averageTransitHours: number | null;
          contractNo: string | null;
          contractValidTo: string | null;
          contractActive: boolean;
        }>(`/api/v1/carriers/${encodeURIComponent(carrierId)}/scorecard${suffix}`);
      },
      listPods: (waybillNo: string) =>
        get<{ items: Pod[] }>(`/api/v1/tracking/${encodeURIComponent(waybillNo)}/pods`),
      downloadPod: (waybillNo: string, fileId: string) =>
        requestBlob(
          `/api/v1/tracking/${encodeURIComponent(waybillNo)}/pods/${encodeURIComponent(fileId)}`,
        ),
      uploadPod: async (
        waybillNo: string,
        input: {
          file: Blob;
          filename?: string;
          kind?: Pod["kind"];
          note?: string;
          receivedBy?: string;
          capturedAt?: string;
        },
      ) => {
        const params = new URLSearchParams();
        if (input.kind) params.set("kind", input.kind);
        if (input.note) params.set("note", input.note);
        if (input.receivedBy) params.set("receivedBy", input.receivedBy);
        if (input.capturedAt) params.set("capturedAt", input.capturedAt);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        const form = new FormData();
        form.append("file", input.file, input.filename ?? "pod");
        const token = getToken?.() ?? null;
        const response = await fetch(
          `${baseUrl}/api/v1/tracking/${encodeURIComponent(waybillNo)}/pods${suffix}`,
          {
            method: "POST",
            body: form,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        );
        const text = await response.text();
        const parsed = text ? (JSON.parse(text) as unknown) : null;
        if (!response.ok) throw new ApiError(response.status, parsed as ApiErrorBody | null);
        return parsed as Pod;
      },
    },
    charges: {
      list: () => get<{ items: Charge[] }>("/api/v1/charges"),
    },
    customer: {
      catalog: () => get<CustomerCatalog>("/api/v1/customer/catalog"),
      stock: () => get<{ items: CustomerStockItem[] }>("/api/v1/customer/stock"),
      users: {
        list: () => get<{ items: CustomerTeamUser[] }>("/api/v1/customer/users"),
        create: (input: {
          username: string;
          email: string;
          password: string;
          displayName?: string;
          customerAdmin?: boolean;
        }) => post<CustomerTeamUser>("/api/v1/customer/users", input),
        update: (id: string, input: { customerAdmin?: boolean; active?: boolean }) =>
          request<CustomerTeamUser>(
            "PATCH",
            `/api/v1/customer/users/${encodeURIComponent(id)}`,
            input,
          ),
        deactivate: (id: string) =>
          request<{ ok: boolean }>(
            "DELETE",
            `/api/v1/customer/users/${encodeURIComponent(id)}`,
          ),
      },
      addresses: {
        list: () =>
          get<{ items: Array<{ id: string; label: string; line1: string; line2: string | null; city: string; postalCode: string | null; country: string | null; latitude: number | null; longitude: number | null; createdAt: string }> }>(
            "/api/v1/customer/addresses",
          ),
        create: (input: { label: string; line1: string; line2?: string; city: string; postalCode?: string; country?: string; latitude?: number; longitude?: number }) =>
          post<{ id: string }>("/api/v1/customer/addresses", input),
        update: (id: string, input: { label?: string; line1?: string; line2?: string | null; city?: string; postalCode?: string | null; country?: string | null; latitude?: number | null; longitude?: number | null }) =>
          request<{ id: string }>("PATCH", `/api/v1/customer/addresses/${encodeURIComponent(id)}`, input),
        remove: (id: string) =>
          request<{ ok: boolean }>("DELETE", `/api/v1/customer/addresses/${encodeURIComponent(id)}`),
      },
      apiKeys: {
        list: () =>
          get<{ items: Array<{ id: string; name: string; prefix: string; roles: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }> }>(
            "/api/v1/customer/api-keys",
          ),
        create: (input: { name: string }) =>
          post<{ id: string; name: string; prefix: string; token: string }>("/api/v1/customer/api-keys", input),
        rotate: (id: string) =>
          post<{ id: string; name: string; prefix: string; token: string }>(
            `/api/v1/customer/api-keys/${encodeURIComponent(id)}/rotate`,
          ),
        revoke: (id: string) =>
          request<{ ok: boolean }>("DELETE", `/api/v1/customer/api-keys/${encodeURIComponent(id)}`),
      },
      orders: {
        list: (query: { status?: string; q?: string; page?: number; pageSize?: number } = {}) => {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) params.set(key, String(value));
          }
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<Page<Order>>(`/api/v1/customer/orders${suffix}`);
        },
        get: (id: string) => get<Order>(`/api/v1/customer/orders/${encodeURIComponent(id)}`),
        create: (input: Omit<CreateOrderInput, "customerId">) =>
          post<Order>("/api/v1/customer/orders", input),
        createDraft: (input: Omit<CreateOrderInput, "customerId">) =>
          post<Order>("/api/v1/customer/orders/drafts", input),
        preview: (input: Omit<CreateOrderInput, "customerId">) =>
          post<FreightQuote>("/api/v1/customer/orders/preview", input),
        source: (input: { lines: OrderLineInput[] }) =>
          post<{ items: WarehouseSourcingItem[] }>("/api/v1/customer/orders/source", input),
        quotePdf: (input: Omit<CreateOrderInput, "customerId">) =>
          requestBlob("/api/v1/customer/quotes/pdf", { method: "POST", body: input }),
        updateDraft: (
          id: string,
          input: {
            warehouseId?: string;
            requestedDate?: string | null;
            remark?: string | null;
            lines?: CreateOrderInput["lines"];
          },
        ) =>
          request<Order>(
            "PATCH",
            `/api/v1/customer/orders/${encodeURIComponent(id)}/draft`,
            input,
          ),
        submitDraft: (id: string) =>
          post<Order>(`/api/v1/customer/orders/${encodeURIComponent(id)}/submit`),
      },
      reports: {
        summary: (query: { from: string; to: string; groupBy?: ReportingGroupBy }) => {
          const params = new URLSearchParams({ from: query.from, to: query.to });
          if (query.groupBy) params.set("groupBy", query.groupBy);
          return get<ReportingSummary>(`/api/v1/customer/reports/summary?${params.toString()}`);
        },
        operations: (query: {
          from: string;
          to: string;
          groupBy?: ReportingOperationsGroupBy;
        }) => {
          const params = new URLSearchParams({ from: query.from, to: query.to });
          if (query.groupBy) params.set("groupBy", query.groupBy);
          return get<ReportingOperations>(
            `/api/v1/customer/reports/operations?${params.toString()}`,
          );
        },
        kpi: (query: { from: string; to: string; groupBy?: ReportingOperationsGroupBy }) => {
          const params = new URLSearchParams({ from: query.from, to: query.to });
          if (query.groupBy) params.set("groupBy", query.groupBy);
          return get<ReportingKpi>(`/api/v1/customer/reports/kpi?${params.toString()}`);
        },
      },
      appointments: {
        list: (query: { from?: string; to?: string; warehouseId?: string } = {}) => {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) params.set(key, value);
          }
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<{ items: DockAppointment[] }>(`/api/v1/customer/appointments${suffix}`);
        },
        create: (input: {
          warehouseId: string;
          dockCode: string;
          startsAt: string;
          endsAt: string;
          carrierName?: string;
          waybillNo?: string;
        }) => post<DockAppointment>("/api/v1/customer/appointments", input),
        cancel: (id: string) =>
          request<DockAppointment>(
            "PATCH",
            `/api/v1/customer/appointments/${encodeURIComponent(id)}/cancel`,
          ),
      },
    },
    rateCards: {
      list: () => get<{ items: RateCard[] }>("/api/v1/rate-cards"),
      create: (input: CreateRateCardInput) => post<RateCard>("/api/v1/rate-cards", input),
      update: (id: string, input: Partial<CreateRateCardInput> & { active?: boolean }) =>
        request<RateCard>("PATCH", `/api/v1/rate-cards/${encodeURIComponent(id)}`, input),
      createVersion: (id: string) =>
        post<RateCard>(`/api/v1/rate-cards/${encodeURIComponent(id)}/versions`),
      submit: (id: string) =>
        post<RateCard>(`/api/v1/rate-cards/${encodeURIComponent(id)}/submit`),
      approve: (id: string) =>
        post<RateCard>(`/api/v1/rate-cards/${encodeURIComponent(id)}/approve`),
      activate: (id: string) =>
        post<RateCard>(`/api/v1/rate-cards/${encodeURIComponent(id)}/activate`),
      rules: (id: string) =>
        get<{ items: RateRule[] }>(`/api/v1/rate-cards/${encodeURIComponent(id)}/rules`),
      createRule: (input: CreateRateRuleInput) => post<RateRule>("/api/v1/rate-rules", input),
      updateRule: (id: string, input: Partial<CreateRateRuleInput> & { active?: boolean }) =>
        request<RateRule>("PATCH", `/api/v1/rate-rules/${encodeURIComponent(id)}`, input),
    },
    surcharges: {
      list: () => get<{ items: SurchargeRule[] }>("/api/v1/billing/surcharge-rules"),
      create: (input: CreateSurchargeRuleInput) =>
        post<SurchargeRule>("/api/v1/billing/surcharge-rules", input),
      archive: (id: string) =>
        request<SurchargeRule>(
          "PATCH",
          `/api/v1/billing/surcharge-rules/${encodeURIComponent(id)}/archive`,
        ),
    },
    indexRates: {
      list: () => get<{ items: IndexRate[] }>("/api/v1/billing/index-rates"),
      create: (input: CreateIndexRateInput) =>
        post<IndexRate>("/api/v1/billing/index-rates", input),
    },
    billing: {
      driverExpenses: {
        list: (query: { status?: DriverExpenseStatus; waybillNo?: string } = {}) => {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) params.set(key, value);
          }
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<{ items: DriverExpense[] }>(`/api/v1/billing/driver-expenses${suffix}`);
        },
        approve: (id: string, input: { note?: string | null } = {}) =>
          post<DriverExpense>(
            `/api/v1/billing/driver-expenses/${encodeURIComponent(id)}/approve`,
            input,
          ),
        reject: (id: string, input: { note?: string | null } = {}) =>
          post<DriverExpense>(
            `/api/v1/billing/driver-expenses/${encodeURIComponent(id)}/reject`,
            input,
          ),
      },
      budgets: {
        list: () => get<{ items: Budget[] }>("/api/v1/billing/budgets"),
        create: (input: CreateBudgetInput) => post<Budget>("/api/v1/billing/budgets", input),
        update: (id: string, input: UpdateBudgetInput) =>
          request<Budget>("PATCH", `/api/v1/billing/budgets/${encodeURIComponent(id)}`, input),
        remove: (id: string) =>
          request<{ ok: true }>("DELETE", `/api/v1/billing/budgets/${encodeURIComponent(id)}`),
        variance: (query: { from?: string; to?: string } = {}) => {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) params.set(key, value);
          }
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<BudgetVarianceReport>(`/api/v1/billing/budget-vs-actual${suffix}`);
        },
      },
      carrierSettlements: {
        list: (query: { status?: CarrierSettlementStatus; carrierId?: string; from?: string; to?: string; limit?: number } = {}) => {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) params.set(key, String(value));
          }
          const suffix = params.toString() ? `?${params.toString()}` : "";
          return get<{ items: CarrierCostSettlement[] }>(
            `/api/v1/carrier-costs/settlements${suffix}`,
          );
        },
        update: (id: string, input: UpdateCarrierSettlementInput) =>
          request<CarrierCostSettlement>(
            "PATCH",
            `/api/v1/carrier-costs/${encodeURIComponent(id)}/settlement`,
            input,
          ),
      },
      listStatements: (query: { status?: string; customerId?: string } = {}) =>
        get<{ items: Statement[] }>(`/api/v1/statements${statementQuery(query)}`),
      getStatement: (id: string) => get<StatementDetail>(`/api/v1/statements/${id}`),
      createStatement: (input: CreateStatementInput) => post<Statement>("/api/v1/statements", input),
      lockStatement: (id: string) => post<Statement>(`/api/v1/statements/${id}/lock`),
      exportStatementCsv: (id: string) => requestText("GET", `/api/v1/statements/${id}/export`),
      listInvoices: (query: { customerId?: string } = {}) => {
        const params = new URLSearchParams();
        if (query.customerId) params.set("customerId", query.customerId);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{ items: Invoice[] }>(`/api/v1/invoices${suffix}`);
      },
      getInvoice: (id: string) => get<InvoiceDetail>(`/api/v1/invoices/${id}`),
      aging: (asOf?: string) => {
        const params = new URLSearchParams();
        if (asOf) params.set("asOf", asOf);
        const suffix = params.toString() ? `?${params.toString()}` : "";
        return get<{
          asOf: string;
          netDays: number;
          rows: Array<{
            customerId: string;
            currency: string;
            days0To30: number;
            days31To60: number;
            days61To90: number;
            daysOver90: number;
            total: number;
          }>;
        }>(`/api/v1/billing/aging${suffix}`);
      },
      createInvoice: (input: CreateInvoiceInput) => post<Invoice>("/api/v1/invoices", input),
      exportInvoiceCsv: (id: string) => requestText("GET", `/api/v1/invoices/${id}/export`),
      downloadInvoicePdf: (id: string) => requestBlob(`/api/v1/invoices/${encodeURIComponent(id)}/pdf`),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
