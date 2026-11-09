import { AppError, UpdateRateCardInputSchema, UpdateRateRuleInputSchema } from "@logistics/contracts";
import type {
  CreateRateCardInput,
  CreateRateRuleInput,
  FreightQuote,
  QuoteFreightInput,
  RateCard,
  RateRule,
  ShipmentMetrics,
} from "@logistics/contracts";
import type { z } from "zod";
import { quoteFreight } from "./pricing.ts";
import type { RateRepository } from "./rate-repository.ts";

type UpdateRateCardInput = z.infer<typeof UpdateRateCardInputSchema>;
type UpdateRateRuleInput = z.infer<typeof UpdateRateRuleInputSchema>;

function assertDateWindow(effectiveFrom: string | null, effectiveTo: string | null): void {
  if (effectiveFrom !== null && effectiveTo !== null && effectiveFrom > effectiveTo) {
    throw new AppError("VALIDATION_FAILED", "effectiveFrom must not be after effectiveTo");
  }
}

function assertSameCurrency(rule: { unitPrice: { currency: string }; minimumCharge: { currency: string } }): void {
  if (rule.unitPrice.currency !== rule.minimumCharge.currency) {
    throw new AppError("VALIDATION_FAILED", "unitPrice and minimumCharge must use the same currency");
  }
}

/**
 * Application service for rate-card management and freight quoting. HTTP routes
 * and the shipment.delivered handler both go through this class so validation
 * and matching stay in one place.
 */
export class RateService {
  constructor(private readonly repository: RateRepository) {}

  createCard(tenantId: string, input: CreateRateCardInput): Promise<RateCard> {
    assertDateWindow(input.effectiveFrom ?? null, input.effectiveTo ?? null);
    return this.repository.createCard(tenantId, input);
  }

  getCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.repository.getCard(tenantId, id);
  }

  listCards(tenantId: string): Promise<RateCard[]> {
    return this.repository.listCards(tenantId);
  }

  async updateCard(
    tenantId: string,
    id: string,
    input: UpdateRateCardInput,
  ): Promise<RateCard | null> {
    const existing = await this.repository.getCard(tenantId, id);
    if (!existing) return null;
    const effectiveFrom =
      input.effectiveFrom !== undefined ? input.effectiveFrom : existing.effectiveFrom;
    const effectiveTo = input.effectiveTo !== undefined ? input.effectiveTo : existing.effectiveTo;
    assertDateWindow(effectiveFrom, effectiveTo);
    return this.repository.updateCard(tenantId, id, input);
  }

  createVersion(tenantId: string, id: string): Promise<RateCard | null> {
    return this.repository.createVersion(tenantId, id);
  }

  submitCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.repository.submitCard(tenantId, id);
  }

  approveCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.repository.approveCard(tenantId, id);
  }

  activateCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.repository.activateCard(tenantId, id);
  }

  async createRule(tenantId: string, input: CreateRateRuleInput): Promise<RateRule> {
    assertSameCurrency(input);
    await this.requireCard(tenantId, input.rateCardId);
    return this.repository.createRule(tenantId, input);
  }

  listRules(tenantId: string, rateCardId: string): Promise<RateRule[]> {
    return this.repository.listRules(tenantId, rateCardId);
  }

  async updateRule(
    tenantId: string,
    id: string,
    input: UpdateRateRuleInput,
  ): Promise<RateRule | null> {
    const existing = await this.repository.getRule(tenantId, id);
    if (!existing) return null;

    const unitPrice = input.unitPrice ?? existing.unitPrice;
    const minimumCharge = input.minimumCharge ?? existing.minimumCharge;
    assertSameCurrency({ unitPrice, minimumCharge });

    if (input.rateCardId !== undefined && input.rateCardId !== existing.rateCardId) {
      await this.requireCard(tenantId, input.rateCardId);
    }

    return this.repository.updateRule(tenantId, id, { ...input, unitPrice, minimumCharge });
  }

  async quote(
    tenantId: string,
    input: QuoteFreightInput,
    asOf: string,
  ): Promise<FreightQuote | null> {
    const metrics: ShipmentMetrics = {
      weightKg: input.weightKg ?? 0,
      volumeM3: input.volumeM3 ?? 0,
      pieces: input.pieces ?? 0,
    };
    const cards = await this.repository.findApplicableCards(tenantId, input.customerId, asOf);
    return quoteFreight(cards, {
      customerId: input.customerId,
      originCity: input.originCity ?? null,
      destinationCity: input.destinationCity ?? null,
      metrics,
      asOf,
    });
  }

  private async requireCard(tenantId: string, rateCardId: string): Promise<RateCard> {
    const card = await this.repository.getCard(tenantId, rateCardId);
    if (!card) throw new AppError("NOT_FOUND", "rate card not found");
    return card;
  }
}
