import { randomUUID } from "node:crypto";
import type {
  Carrier,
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
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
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
 * Builds the candidate list for one lane. Today the only facts available are
 * the carrier the caller asked for, the policy's preferred carrier and mdm's
 * default carrier; rate quotes join this list once #36 lands.
 */
export function buildCandidates(
  payload: { carrierId?: string; carrierName?: string },
  policy: CarrierPolicy | null,
  defaultCarrier: Carrier | null,
): CarrierCandidate[] {
  const candidates: CarrierCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: CarrierCandidate) => {
    if (seen.has(candidate.carrierId)) return;
    seen.add(candidate.carrierId);
    candidates.push(candidate);
  };

  if (payload.carrierId) {
    push({
      carrierId: payload.carrierId,
      carrierName: payload.carrierName ?? defaultCarrier?.name ?? "UNKNOWN",
      serviceLevel: null,
      transitDays: null,
      amountMinor: null,
      currency: null,
      origin: "CALLER",
    });
  }
  if (policy?.preferredCarrierId) {
    push({
      carrierId: policy.preferredCarrierId,
      carrierName: policy.preferredCarrierName ?? "UNKNOWN",
      serviceLevel: null,
      transitDays: null,
      amountMinor: null,
      currency: null,
      origin: "POLICY",
    });
  }
  if (defaultCarrier) {
    push({
      carrierId: defaultCarrier.id,
      carrierName: defaultCarrier.name,
      serviceLevel: defaultCarrier.serviceLevel,
      transitDays: null,
      amountMinor: null,
      currency: null,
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

    const [policy, defaultCarrier] = await Promise.all([
      this.getPolicy(tenantId),
      this.mdm.getDefaultCarrier(tenantId),
    ]);
    const selection = selectCarrier({
      policy,
      requestedCarrierId: payload.carrierId ?? null,
      candidates: buildCandidates(payload, policy, defaultCarrier),
    });
    if (!selection) {
      throw new AppError("UNPROCESSABLE", "no carrier is available for this waybill");
    }

    const sequence = await this.reference.next(tenantId, "waybill");
    const waybillNo = formatReference("WB", new Date().getUTCFullYear(), sequence);
    const transitDays = selection.transitDays ?? DEFAULT_TRANSIT_DAYS;
    const estimated = new Date(Date.now() + transitDays * 24 * 60 * 60 * 1000);

    const { rows } = await this.db.query<WaybillRow>(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery, selection_strategy, selection_reason)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', $8, $9, $10, $11, $12)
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
