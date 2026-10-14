import type { CreateRateCardInput, CreateRateRuleInput, RateRepository } from "./rate-repository.ts";
import { quoteFreight, type FreightQuote, type RateCard, type RateRule, type ShipmentMetrics } from "./pricing.ts";

export interface QuoteFreightRequest {
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  metrics: ShipmentMetrics;
  /** ISO date (YYYY-MM-DD) used for rate-card effective dates. */
  asOf: string;
}

/**
 * Application service for rate-card management and freight quoting. HTTP routes
 * and the shipment.delivered handler can use it as soon as the additive DTOs
 * and metric port tracked in issue #39 are available.
 */
export class RateService {
  constructor(private readonly repository: RateRepository) {}

  createCard(input: CreateRateCardInput): Promise<RateCard> {
    return this.repository.createCard(input);
  }

  createRule(input: CreateRateRuleInput): Promise<RateRule> {
    return this.repository.createRule(input);
  }

  listCards(tenantId: string): Promise<RateCard[]> {
    return this.repository.listCards(tenantId);
  }

  async quote(tenantId: string, request: QuoteFreightRequest): Promise<FreightQuote | null> {
    const cards = await this.repository.findApplicableCards(tenantId, request.customerId, request.asOf);
    return quoteFreight(cards, request);
  }
}
