import type {
  Clock,
  CreateOrderInput,
  FreightQuote,
  MdmPort,
  OrdersPort,
  OutboundPort,
  ShipmentMetrics,
  TransportPort,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { FLAT_FREIGHT_FEE } from "./billing-defaults.ts";
import type { RateService } from "./rate-service.ts";

const EMPTY_METRICS: ShipmentMetrics = { weightKg: 0, volumeM3: 0, pieces: 0 };

/**
 * Dry-run pricing: resolves customer/route/metrics, calls the rate engine and
 * returns a quote. It never writes charges, margin or events.
 */
export class ChargePreviewService {
  constructor(
    private readonly rates: RateService,
    private readonly orders: OrdersPort,
    private readonly transport: TransportPort,
    private readonly outbound: OutboundPort,
    private readonly mdm: MdmPort,
    private readonly clock: Clock,
  ) {}

  async previewByOrder(tenantId: string, orderId: string): Promise<FreightQuote> {
    const customerId = await this.orders.getOrderCustomer(tenantId, orderId);
    if (!customerId) throw new AppError("NOT_FOUND", "order not found");

    const [metrics, shipments] = await Promise.all([
      this.orders.getShipmentMetrics(tenantId, orderId),
      this.outbound.list(tenantId),
    ]);
    const waybillNo = shipments.find((shipment) => shipment.orderId === orderId)?.waybillNo ?? null;
    const waybill = waybillNo ? await this.transport.getByWaybillNo(tenantId, waybillNo) : null;

    return this.quote(
      tenantId,
      customerId,
      waybill?.originCity ?? null,
      waybill?.destinationCity ?? null,
      metrics ?? EMPTY_METRICS,
    );
  }

  async previewDraft(tenantId: string, input: CreateOrderInput): Promise<FreightQuote> {
    const [customer, warehouse] = await Promise.all([
      this.mdm.getCustomer(tenantId, input.customerId),
      this.mdm.getWarehouse(tenantId, input.warehouseId),
    ]);
    if (!customer) throw new AppError("NOT_FOUND", "customer not found");
    if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");

    const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
    const items = await Promise.all(itemIds.map((itemId) => this.mdm.getItem(tenantId, itemId)));
    const byId = new Map(items.filter((item) => item !== null).map((item) => [item.id, item]));

    let weightKg = 0;
    let volumeM3 = 0;
    let pieces = 0;
    for (const line of input.lines) {
      const item = byId.get(line.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      weightKg += item.weightKg * line.quantity;
      volumeM3 += item.volumeM3 * line.quantity;
      pieces += line.quantity;
    }

    return this.quote(tenantId, input.customerId, warehouse.city, null, {
      weightKg: Math.round(weightKg * 1000) / 1000,
      volumeM3: Math.round(volumeM3 * 10000) / 10000,
      pieces,
    });
  }

  private async quote(
    tenantId: string,
    customerId: string,
    originCity: string | null,
    destinationCity: string | null,
    metrics: ShipmentMetrics,
  ): Promise<FreightQuote> {
    const quote = await this.rates.quote(
      tenantId,
      {
        customerId,
        originCity: originCity ?? undefined,
        destinationCity: destinationCity ?? undefined,
        weightKg: metrics.weightKg,
        volumeM3: metrics.volumeM3,
        pieces: metrics.pieces,
      },
      this.clock.now().toISOString().slice(0, 10),
    );
    if (quote) return quote;
    return {
      rateCardId: null,
      rateRuleId: null,
      basis: "FLAT",
      billableQuantity: 1,
      unitPrice: null,
      computedAmount: { ...FLAT_FREIGHT_FEE },
      minimumApplied: false,
      amount: { ...FLAT_FREIGHT_FEE },
    };
  }
}
