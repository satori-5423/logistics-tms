# Billing module

Freight charges for delivered shipments. Owns schema `billing` and consumes
`shipment.delivered`.

## Tables

| Table | Purpose |
| --- | --- |
| `billing.charge` | One freight charge per delivered order, with the pricing snapshot |
| `billing.rate_card` | Named price list, either customer-specific or tenant-default |
| `billing.rate_rule` | A price line inside a rate card |

`rate_card.customer_id = null` makes the card the tenant default. A card may
also have an effective-date window (`effective_from` / `effective_to`, both
inclusive). Rules belong to exactly one card and define a route filter, a
basis, a unit price and a minimum charge. All money is stored in minor units.

## Pricing

`src/pricing.ts` is a pure engine. It receives a snapshot of the rate cards and
the shipment metrics, and returns a quote with full rule traceability, or null
when nothing matches.

Supported bases:

| Basis | Billable quantity |
| --- | --- |
| `WEIGHT` | `weightKg` |
| `VOLUME` | `volumeM3` |
| `PIECE` | `pieces`, truncated to whole units |
| `FLAT` | `1` |

The final amount is `max(round(unitPrice * quantity), minimumCharge)`. A rule
matches when its card is active, the card applies to the customer or is the
tenant default, the effective window contains the billing date, and each
non-null route field (case-insensitive) equals the shipment city.

When more than one rule matches, precedence is:

1. customer-specific card before tenant-default card,
2. more matched route dimensions before fewer,
3. higher rule priority,
4. stable card/rule id ordering for determinism.

## Charge traceability

Every charge stores the winning `rate_card_id`, `rate_rule_id`, `basis`,
`billable_quantity`, `unit_price`, `minimum_applied` and `charge_key`. These are
historical snapshots and intentionally have no foreign key, so changing or
retiring a rate card never rewrites how a delivered shipment was billed.

`(tenant_id, order_id, charge_key)` is unique. The `shipment.delivered` handler
must remain idempotent because the outbox may redeliver an event.

## HTTP API

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/charges` | `billing:read`, or a bound customer | List charges |

Staff see all charges of the tenant. A customer account only sees charges whose
`customer_id` matches the account, which is why `createCharge` takes the
customer id from the event.

## Status

The data model, matching/calculation engine, repository, pricing snapshot and
tests are implemented. Rate-card management routes and the automatic
`shipment.delivered` pricing call are waiting for the additive contract in
issue #39 (rate-card DTOs and an order shipment-metrics port). Until then the
handler keeps the flat demo fee.

## Tests

- `src/pricing.test.ts`: unit coverage for every basis, minimums, matching
  precedence, route/date filters and rounding.
- `src/rate-repository.integration.test.ts`: database coverage for cards, rules,
  quoting and the charge snapshot/idempotency. Skipped when no database is
  reachable.
- `src/routes.integration.test.ts`: charge list scoping for staff and customers.
