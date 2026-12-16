import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Carrier,
  CarrierRateQuote,
  Db,
  EventBus,
  MdmPort,
  ReferencePort,
  TransportPort,
  Waybill,
} from "@logistics/contracts";
import { AppError, EventPayloads, formatReference } from "@logistics/contracts";
import type { CarrierCandidate, CarrierPolicy, CarrierPolicyInput } from "./carrier-selection.ts";
import { selectCarrier } from "./carrier-selection.ts";

/**
 * Driver assignment input. The Waybill DTO stays unchanged, so assignment is
 * written through its own patch route and the driver app has a dedicated read
 * model instead of widening the shared contract.
 */
export const AssignDriverInputSchema = z.object({
  driverUserId: z.string().uuid().nullable(),
});
export type AssignDriverInput = z.infer<typeof AssignDriverInputSchema>;

/** Read model of the driver app: only the fields a driver needs. */
export interface DriverWaybill {
  id: string;
  waybillNo: string;
  orderId: string;
  customerId: string;
  status: Waybill["status"];
  originCity: string;
  destinationCity: string;
  estimatedDelivery: string | null;
  createdAt: string;
}

interface WaybillRow {
  id: string;
  tenant_id: string;
  waybill_no: string;
  order_id: string;
  customer_id: string;
  carrier_id: string;
  carrier_name: string;
  status: Waybill["status"];
  origin_city: string;
  destination_city: string;
  estimated_delivery: Date | string | null;
  created_at: Date | string;
  selection_strategy: string;
  selection_reason: string;
  dangerous_goods: boolean;
}

interface PolicyRow {
  strategy: CarrierPolicy["strategy"];
  preferred_carrier_id: string | null;
  preferred_carrier_name: string | null;
}

/** Used when the selected carrier has no known transit time. */
const DEFAULT_TRANSIT_DAYS = 3;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (value instanceof Date) {
    // postgres returns `date` columns as a Date at local midnight, so reading
    // the UTC parts would shift the calendar day for any non-UTC timezone.
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

export function mapWaybill(row: WaybillRow): Waybill {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    waybillNo: row.waybill_no,
    orderId: row.order_id,
    customerId: row.customer_id,
    carrierId: row.carrier_id,
    carrierName: row.carrier_name,
    status: row.status,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    estimatedDelivery: dateOnly(row.estimated_delivery),
    createdAt: iso(row.created_at),
    dangerousGoods: Boolean(row.dangerous_goods),
  };
}

export function mapDriverWaybill(row: WaybillRow): DriverWaybill {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    orderId: row.order_id,
    customerId: row.customer_id,
    status: row.status,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    estimatedDelivery: dateOnly(row.estimated_delivery),
    createdAt: iso(row.created_at),
  };
}

function mapPolicy(row: PolicyRow): CarrierPolicy {
  return {
    strategy: row.strategy,
    preferredCarrierId: row.preferred_carrier_id,
    preferredCarrierName: row.preferred_carrier_name,
  };
}

/**
 * Builds the candidate list for one lane. Rate quotes are the richest facts
 * (service level, transit time, price) and win over the carrier the caller
 * asked for, the policy's preferred carrier and mdm's default carrier, which
 * are only added when the quote list does not already contain them.
 */
export function buildCandidates(
  payload: { carrierId?: string; carrierName?: string },
  policy: CarrierPolicy | null,
  defaultCarrier: Carrier | null,
  quotes: CarrierRateQuote[] = [],
): CarrierCandidate[] {
  const candidates: CarrierCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: CarrierCandidate) => {
    if (seen.has(candidate.carrierId)) return;
    seen.add(candidate.carrierId);
    candidates.push(candidate);
  };

  const quoted = new Map<string, CarrierRateQuote>();
  for (const quote of quotes) {
    if (quoted.has(quote.carrierId)) continue;
    quoted.set(quote.carrierId, quote);
    push({
      carrierId: quote.carrierId,
      carrierName: quote.carrierName,
      serviceLevel: quote.serviceLevel,
      transitDays: quote.transitDays,
      amountMinor: quote.amount.amount,
      currency: quote.amount.currency,
      origin: "RATE",
    });
  }

  if (payload.carrierId) {
    const quote = quoted.get(payload.carrierId);
    push({
      carrierId: payload.carrierId,
      carrierName: quote?.carrierName ?? payload.carrierName ?? defaultCarrier?.name ?? "UNKNOWN",
      serviceLevel: quote?.serviceLevel ?? null,
      transitDays: quote?.transitDays ?? null,
      amountMinor: quote?.amount.amount ?? null,
      currency: quote?.amount.currency ?? null,
      origin: "CALLER",
    });
  }
  if (policy?.preferredCarrierId) {
    const quote = quoted.get(policy.preferredCarrierId);
    push({
      carrierId: policy.preferredCarrierId,
      carrierName: quote?.carrierName ?? policy.preferredCarrierName ?? "UNKNOWN",
      serviceLevel: quote?.serviceLevel ?? null,
      transitDays: quote?.transitDays ?? null,
      amountMinor: quote?.amount.amount ?? null,
      currency: quote?.amount.currency ?? null,
      origin: "POLICY",
    });
  }
  if (defaultCarrier) {
    const quote = quoted.get(defaultCarrier.id);
    push({
      carrierId: defaultCarrier.id,
      carrierName: quote?.carrierName ?? defaultCarrier.name,
      serviceLevel: quote?.serviceLevel ?? defaultCarrier.serviceLevel,
      transitDays: quote?.transitDays ?? null,
      amountMinor: quote?.amount.amount ?? null,
      currency: quote?.amount.currency ?? null,
      origin: "DEFAULT",
    });
  }
  return candidates;
}

export class WaybillService implements TransportPort {
  constructor(
    private readonly db: Db,
    private readonly reference: ReferencePort,
    private readonly events: EventBus,
    private readonly mdm: MdmPort,
  ) {}

  async createWaybill(input: Parameters<TransportPort["createWaybill"]>[0]): Promise<Waybill> {
    const { tenantId, payload } = input;
    const { rows: existing } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 and order_id = $2`,
      [tenantId, payload.orderId],
    );
    if (existing[0]) return mapWaybill(existing[0]);

    const policy = await this.getPolicy(tenantId);
    // Rate quotes are only needed once a tenant asks for automatic selection;
    // without a policy the caller or mdm's default carrier decides and the
    // historical behaviour stays untouched.
    const [defaultCarrier, quotes] = await Promise.all([
      this.mdm.getDefaultCarrier(tenantId),
      policy
        ? this.mdm.quoteCarrierRates(tenantId, {
            originCity: payload.originCity,
            destinationCity: payload.destinationCity,
          })
        : Promise.resolve<CarrierRateQuote[]>([]),
    ]);
    const selection = selectCarrier({
      policy,
      requestedCarrierId: payload.carrierId ?? null,
      candidates: buildCandidates(payload, policy, defaultCarrier, quotes),
    });
    if (!selection) {
      throw new AppError("UNPROCESSABLE", "no carrier is available for this waybill");
    }

    const dangerousGoods = payload.dangerousGoods === true;
    if (dangerousGoods) {
      // The qualification port is optional in the contract: a missing method
      // means the deploy cannot verify HAZMAT, so dangerous goods are refused.
      const qualified = await this.mdm.hasActiveCarrierQualification?.(tenantId, selection.carrierId, "HAZMAT");
      if (!qualified) {
        throw new AppError("UNPROCESSABLE", "carrier is not qualified for dangerous goods");
      }
    }

    const sequence = await this.reference.next(tenantId, "waybill");
    const waybillNo = formatReference("WB", new Date().getUTCFullYear(), sequence);
    const transitDays = selection.transitDays ?? DEFAULT_TRANSIT_DAYS;
    const estimated = new Date(Date.now() + transitDays * 24 * 60 * 60 * 1000);

    const { rows } = await this.db.query<WaybillRow>(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery, selection_strategy, selection_reason,
          dangerous_goods)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', $8, $9, $10, $11, $12, $13)
       on conflict (tenant_id, order_id) do nothing
       returning *`,
      [
        randomUUID(),
        tenantId,
        waybillNo,
        payload.orderId,
        payload.customerId,
        selection.carrierId,
        selection.carrierName,
        payload.originCity,
        payload.destinationCity,
        estimated.toISOString().slice(0, 10),
        selection.strategy,
        selection.reason,
        dangerousGoods,
      ],
    );
    const row = rows[0];
    if (!row) {
      const { rows: raced } = await this.db.query<WaybillRow>(
        `select * from transport.waybill where tenant_id = $1 and order_id = $2`,
        [tenantId, payload.orderId],
      );
      return mapWaybill(raced[0]!);
    }
    const waybill = mapWaybill(row);
    await this.events.publish(this.db, {
      name: "waybill.created",
      tenantId,
      payload: EventPayloads["waybill.created"].parse({
        waybillId: waybill.id,
        waybillNo: waybill.waybillNo,
        orderId: waybill.orderId,
      }),
    });
    return waybill;
  }

  async updateStatus(tenantId: string, waybillNo: string, status: Waybill["status"]): Promise<void> {
    const { rowCount } = await this.db.query(
      `update transport.waybill set status = $3 where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo, status],
    );
    if (!rowCount) throw new AppError("NOT_FOUND", "waybill not found");
  }

  async getByWaybillNo(tenantId: string, waybillNo: string): Promise<Waybill | null> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );
    return rows[0] ? mapWaybill(rows[0]) : null;
  }

  async getByWaybillNoAnyTenant(waybillNo: string): Promise<Waybill | null> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where waybill_no = $1`,
      [waybillNo],
    );
    return rows[0] ? mapWaybill(rows[0]) : null;
  }

  async list(tenantId: string): Promise<Waybill[]> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 order by created_at desc limit 200`,
      [tenantId],
    );
    return rows.map(mapWaybill);
  }

  /**
   * Assigns or clears the driver of a waybill. Returns null when the waybill
   * does not exist in the tenant, so the route can answer 404.
   */
  async assignDriver(tenantId: string, waybillId: string, driverUserId: string | null): Promise<Waybill | null> {
    const { rows } = await this.db.query<WaybillRow>(
      `update transport.waybill
          set driver_user_id = $3
        where tenant_id = $1 and id = $2
        returning *`,
      [tenantId, waybillId, driverUserId],
    );
    return rows[0] ? mapWaybill(rows[0]) : null;
  }

  /**
   * Driver lookup for driver-scoped tracking routes. The lookup is tenant
   * scoped, so an unknown waybill and another tenant's waybill both return
   * null instead of leaking the assignment.
   */
  async getDriverUserId(tenantId: string, waybillNo: string): Promise<string | null> {
    const { rows } = await this.db.query<{ driver_user_id: string | null }>(
      `select driver_user_id from transport.waybill where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );
    return rows[0]?.driver_user_id ?? null;
  }

  /**
   * Customer reference check used by mdm before merging customers. Tenant
   * scoped: another tenant's waybills never count as a reference.
   */
  async hasCustomerReferences(tenantId: string, customerId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ exists: boolean }>(
      `select exists(
         select 1 from transport.waybill where tenant_id = $1 and customer_id = $2
       ) as exists`,
      [tenantId, customerId],
    );
    return Boolean(rows[0]?.exists);
  }

  /** Waybills assigned to one driver inside the caller's tenant. */
  async listForDriver(tenantId: string, driverUserId: string): Promise<DriverWaybill[]> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill
        where tenant_id = $1 and driver_user_id = $2
        order by created_at desc`,
      [tenantId, driverUserId],
    );
    return rows.map(mapDriverWaybill);
  }

  async getPolicy(tenantId: string): Promise<CarrierPolicy | null> {
    const { rows } = await this.db.query<PolicyRow>(
      `select strategy, preferred_carrier_id, preferred_carrier_name
         from transport.carrier_policy where tenant_id = $1`,
      [tenantId],
    );
    const row = rows[0];
    return row ? mapPolicy(row) : null;
  }

  async setPolicy(tenantId: string, input: CarrierPolicyInput): Promise<CarrierPolicy> {
    const { rows } = await this.db.query<PolicyRow>(
      `insert into transport.carrier_policy
         (tenant_id, strategy, preferred_carrier_id, preferred_carrier_name, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (tenant_id) do update
         set strategy = excluded.strategy,
             preferred_carrier_id = excluded.preferred_carrier_id,
             preferred_carrier_name = excluded.preferred_carrier_name,
             updated_at = now()
       returning strategy, preferred_carrier_id, preferred_carrier_name`,
      [tenantId, input.strategy, input.preferredCarrierId ?? null, input.preferredCarrierName ?? null],
    );
    return mapPolicy(rows[0]!);
  }
}
